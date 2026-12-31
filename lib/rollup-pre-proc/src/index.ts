/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import type { Plugin } from "rollup";
import { createFilter } from "@rollup/pluginutils";
import { cleanCode, getConfigPath, getModulePath, getModuleStarts, getTransformKey, IProcessResult, IResolvedConfig, isInSourceGroup, isSameFile, ITransformResult, resolveConfig, transformCode } from "./processSource";
import { IProcessSourceOptions, IRollupPreProcOptions } from "./interfaces";

export type { IProcessSourceOptions, IRollupPreProcOptions };
export type { IProcessResult } from "./processSource";
export { buildContext, processSource } from "./processSource";

const DEFAULT_INCLUDE = ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx"];
const DEFAULT_EXCLUDE = ["**/node_modules/**"];

// The name of the plugin, which is also the name of its module meta-data
const PLUGIN_NAME = "rollup-pre-proc";

// The name of the plugin of rollup-plugin-typescript2
const TYPESCRIPT2_NAME = "rpt2";

/**
 * The meta-data that is kept for a module that the plugin processes.
 */
interface IModuleMeta {
    /**
     * The key of each rollup-pre-proc plugin that processed the module, by its slot (see getKey).
     */
    [slot: string]: string | null | boolean;

    /**
     * Set when any of them changed the code of the module (see shouldTransformCachedModule).
     */
    changed?: boolean;
}

/**
 * The plugin, with the properties that only Vite uses (the other tools that run rollup plugins ignore
 * them).
 */
interface IVitePlugin extends Plugin {
    /**
     * Run the plugin before those of Vite, which compile TypeScript without keeping the comments, so
     * the directives are still in the code.
     */
    enforce: "pre";

    /**
     * Called with the configuration of Vite, before the `buildStart` hook.
     */
    configResolved: (viteConfig?: { command?: string }) => void;
}

/**
 * Returns the major, minor and patch version of the rollup that runs the plugin, which are 0 when it is
 * not known (such as when another tool runs it).
 */
function getRollupVersion(ctx: any): { major: number, minor: number, patch: number } {
    const version = /^(\d+)\.(\d+)\.(\d+)/.exec((ctx && ctx.meta && ctx.meta.rollupVersion) || "") || [];

    return { major: Number(version[1] || 0), minor: Number(version[2] || 0), patch: Number(version[3] || 0) };
}

/**
 * Returns `true` when rollup runs the plugin and its source maps are as accurate without the map of a
 * module whose code is not moved. Rollup 3 is not: where an earlier map has no mapping for a position,
 * it uses the next mapping of the line, so the map of this plugin (which has more mappings) makes the
 * position of some punctuation more accurate. Rollup 4 (checked from 4.55 on) and 5 use the previous
 * mapping.
 */
function canOmitMap(ctx: any): boolean {
    const version = getRollupVersion(ctx);

    return version.major === 5 || (version.major === 4 && version.minor >= 55);
}

/**
 * Returns `true` when rollup counts a CR, a line separator and a paragraph separator as the end of a
 * line in the source maps, as it does from version 5.0.3 on (which includes MagicString 1.5). The
 * earlier versions only count an LF.
 */
function countsAllLineEnds(ctx: any): boolean {
    const version = getRollupVersion(ctx);

    return version.major > 5 || (version.major === 5 && (version.minor > 0 || version.patch >= 3));
}

/**
 * Returns the result for a rollup hook. Rollup reads a `null` map as "the code was not moved", which
 * is right when no map was generated because the lines were only commented out. When code was moved
 * (such as a removed line) without a map (`sourceMap: false`) the map is left out instead: rollup then
 * reports the source map of an output that has one as likely to be incorrect, rather than keeping a map
 * that no longer matches.
 */
function hookResult(result: ITransformResult | null): { code: string, map?: IProcessResult["map"] } | null {
    if (!result) {
        return null;
    }

    return !result.map && result.moved ? { code: result.code } : { code: result.code, map: result.map };
}

/**
 * Creates a rollup plugin that applies ts-preproc `#if / #ifdef / #ifndef / #elif / #else / #endif`
 * directives in memory during the rollup build.
 *
 * - **Per-file** (`processFiles`, default on): applies the directives via the `transform` hook
 *   as each source module is loaded. Source maps are maintained accurately per file.
 * - **Bundle cleanup** (`processBundle`, default off): removes the remaining preprocessor comments
 *   (directive lines and lines commented out with `//#:`) from each output chunk via the
 *   `renderChunk` hook. It does not evaluate any directives.
 *
 * Definitions can be supplied directly via `options.definitions`, loaded from a
 * ts-preproc JSON config file via `options.configFile`, or both (direct definitions
 * override config-file values). When `options.sourceGroup` is set, per-file processing
 * is limited to the folders listed for that group in the config file's `groups` map.
 *
 * Problems that do not stop the processing (such as an unknown directive or a block that is not
 * closed by an `#endif`) are reported as rollup warnings, and an invalid `#if` expression fails
 * the build; both include the module and line. A definition group that is not in the config file,
 * a `sourceGroup` folder that does not exist, and a `sourceGroup` that contains none of the modules
 * of the build that match the `include` / `exclude` patterns, are also reported as warnings. The
 * config file is only read (and the options that need it are only checked) when `processFiles` is on.
 *
 * The plugin can also be used in Vite, where it runs before the plugins of Vite (`enforce: "pre"`), so
 * it processes the TypeScript sources.
 *
 * The package has no default export: import the named `rollupPreProc` function.
 *
 * @example
 * ```js
 * // rollup.config.js
 * import { rollupPreProc } from '@nevware21/rollup-pre-proc';
 *
 * export default {
 *   plugins: [
 *     rollupPreProc({
 *       definitions: { DEBUG: true },
 *       removeExcluded: false   // default: comment out excluded blocks
 *     })
 *   ]
 * };
 * ```
 */
export function rollupPreProc(options: IRollupPreProcOptions = {}): Plugin {
    const processFiles = options.processFiles !== false;
    const processBundle = options.processBundle === true;
    const removeExcluded = options.removeExcluded === true;
    const sourceMap = options.sourceMap !== false;

    // Relative patterns are resolved against options.cwd (or process.cwd())
    const idFilter = createFilter(
        options.include || DEFAULT_INCLUDE,
        options.exclude !== undefined ? options.exclude : DEFAULT_EXCLUDE,
        { resolve: options.cwd }
    );

    // A query (such as the "?t=..." of the Vite dev server) or the "\\?\" of a Windows long path is
    // not matched by the patterns. An id with a "\0" is a virtual module, also when it is in the query
    const filter = (id: string) => id.indexOf("\0") < 0 && idFilter(getModulePath(id));

    // The config file, definitions and sourceGroup folders, read once per build
    let config: IResolvedConfig | undefined;

    // The text kept in the meta-data of the modules that the build transforms (see getKey and
    // shouldTransformCachedModule), without and with the jsx option, made when it is first used after the
    // config is read: a module may be transformed before the buildStart hook, which may read another value of
    // the jsx option than the options hook, without reading the config again
    let transformKeys: Array<string | null | undefined> = [];

    // The name under which this plugin keeps its key (see getKey) in the meta-data of a module: its
    // position among the rollup-pre-proc plugins of the build, so that several of them keep theirs
    // apart (see buildStart)
    let slot = "0";

    // The number of rollup-pre-proc plugins of the build, whose slots are the ones below it
    let slotCount = 1;

    // Whether rollup-plugin-typescript2 is listed after this plugin (see shouldTransformCachedModule)
    let beforeTypeScript2 = false;

    // Whether the Vite dev server runs the plugin
    let devServer = false;

    // Whether rollup parses JSX in the modules (its jsx option), so a module that is not a .jsx or .tsx
    // module, such as a .js module, may have JSX (see transformCode). Read in the options hook, as an
    // earlier plugin may load a module in its buildStart hook, so the module is transformed before the
    // buildStart hook of this plugin is called, and again in buildStart, from the normalized options
    let jsxInput = false;

    // Whether a module of the build is in the sourceGroup, which is reported when none is
    let groupMatched = false;

    // Whether any module of the build was parsed, which is not reported by a tool that loads the
    // modules when they are requested (such as the Vite dev server)
    let modulesParsed = false;

    // The modules that do not match the include / exclude patterns, while no module is in the
    // sourceGroup, to report whether the modules of the group are among them (see buildEnd)
    let filteredIds: string[] = [];

    // Whether the options hook was called for the build, before its buildStart hook
    let hasOptions = false;

    /**
     * Forgets the config file, which is read again in every build (watch mode), and the modules (see buildEnd)
     * of the previous build.
     */
    function resetBuild() {
        config = undefined;
        groupMatched = false;
        modulesParsed = false;
        filteredIds = [];
    }

    function getConfig(ctx: any): IResolvedConfig {
        if (!config) {
            config = resolveConfig(options);
            transformKeys = [];
            if (ctx && typeof ctx.warn === "function") {
                config.warnings.forEach((warning) => ctx.warn(warning));
            }
        }

        return config;
    }

    /**
     * Returns the text that is kept in the meta-data of the modules that the build transforms (see
     * getTransformKey), for the definitions and the jsx option of the build.
     */
    function getKey(ctx: any): string | null {
        const cfg = getConfig(ctx);
        const idx = jsxInput ? 1 : 0;
        let key = transformKeys[idx];
        if (key === undefined) {
            key = transformKeys[idx] = getTransformKey(cfg.context, removeExcluded, sourceMap, jsxInput);
        }

        return key;
    }

    /**
     * Returns `true` when the module is processed by the transform hook: it matches the filters, and
     * is in the sourceGroup (if any).
     */
    function isProcessed(ctx: any, id: string): boolean {
        return processFiles && filter(id) && isInSourceGroup(id, getConfig(ctx));
    }

    /**
     * Returns whether to generate the source map of a module. Rollup 4 and 5 only need it when code was
     * moved (see canOmitMap and transformCode): otherwise the plugin returns a `null` map, which is as
     * accurate and takes less time and memory. It is always generated for the Vite dev server, which would serve
     * the module without its original code, and when the build has several rollup-pre-proc plugins: a later one
     * may restore the lines that this one comments out, and its map then has their positions after the //#:
     */
    function getMapMode(ctx: any): boolean | "moved" {
        if (!sourceMap) {
            return false;
        }

        return devServer || slotCount > 1 || !canOmitMap(ctx) || "moved";
    }

    const plugin: IVitePlugin = {
        name: PLUGIN_NAME,
        enforce: "pre",

        // Only tells this plugin apart from the others, also in a copy of it (see buildStart)
        api: {},

        configResolved(viteConfig) {
            devServer = !!viteConfig && viteConfig.command === "serve";
        },

        options: {
            // After the options hooks of the other plugins, which may set the jsx option (each one gets
            // the options that the one before it returned), but before that of a later plugin whose
            // options hook is also "post"
            order: "post",
            handler(rawOptions?: { jsx?: unknown }) {
                // The options before rollup normalizes them (returns null to keep them). With a version
                // of rollup that has the jsx option, it is set (not false or left out) in the same cases
                // as in the normalized options of buildStart, while an older rollup (such as rollup 3)
                // leaves it out of those as an unknown option
                jsxInput = !!(rawOptions && rawOptions.jsx);

                // Not in buildStart, as the modules that an earlier plugin loads in its buildStart hook
                // are also modules of the build, and are transformed with its config
                resetBuild();
                hasOptions = true;
                return null;
            }
        },

        buildStart(inputOptions?: { plugins?: any[], jsx?: unknown }) {
            // The position of this plugin among the rollup-pre-proc plugins of the build (or "0" when
            // it is not found, such as when another tool runs the plugin, so that they share one). They
            // may be copies of the plugins (such as in Vite 7), which have the same api object
            const allPlugins = (inputOptions && Array.isArray(inputOptions.plugins) ? inputOptions.plugins : []).filter(Boolean);
            const plugins = allPlugins.filter((item) => item.name === PLUGIN_NAME);
            slot = String(Math.max(0, plugins.map((item) => item.api).indexOf(plugin.api)));
            slotCount = Math.max(1, plugins.length);
            beforeTypeScript2 = allPlugins.slice(allPlugins.map((item) => item.api).indexOf(plugin.api) + 1)
                .some((item) => item.name === TYPESCRIPT2_NAME);
            jsxInput = !!(inputOptions && inputOptions.jsx);

            if (!hasOptions) {
                // The tool that runs the plugin does not call its options hook (for each build)
                resetBuild();
            }

            hasOptions = false;
            if (processFiles) {
                const cfgPath = getConfigPath(options);
                if (cfgPath && typeof this.addWatchFile === "function") {
                    // Watch the config file before reading it, so fixing a broken config triggers a rebuild
                    this.addWatchFile(cfgPath);
                }

                // Fails the build early when the config file is invalid
                getConfig(this);
            }
        },

        watchChange(id: string) {
            // Read the config file again when it changes, also when buildStart is not called again
            // (such as in the Vite dev server)
            if (config && config.cfgPath && isSameFile(id, config.cfgPath)) {
                config = undefined;
            }
        },

        transform(code: string, id: string) {
            if (!processFiles || !filter(id)) {
                return null;
            }

            const ctx = this;
            const cfgPath = getConfigPath(options);
            if (cfgPath && ctx && typeof ctx.addWatchFile === "function") {
                // Re-transform this module in watch mode when the config file changes. Before reading the
                // config file, so fixing a broken one triggers a rebuild, also when an earlier plugin loads
                // the module in its buildStart hook, which then fails the build before that of this plugin
                ctx.addWatchFile(cfgPath);
            }

            const cfg = getConfig(ctx);
            if (!isInSourceGroup(id, cfg)) {
                return null;
            }

            groupMatched = true;

            // Keep the definitions (and the jsx option) the module is transformed with, so a later build
            // that reuses rollup's cache transforms it again when they differ (see
            // shouldTransformCachedModule). The Vite dev server, which has no such cache, returns a frozen
            // object for a module without meta-data
            const info = ctx && typeof ctx.getModuleInfo === "function" ? ctx.getModuleInfo(id) : null;
            let keys: IModuleMeta | undefined;
            if (info && info.meta && Object.isExtensible(info.meta)) {
                keys = (info.meta[PLUGIN_NAME] || (info.meta[PLUGIN_NAME] = {})) as IModuleMeta;
                keys[slot] = getKey(ctx);
            }

            // Report the problems as warnings for this module and line
            const report = ctx && typeof ctx.warn === "function" ? (message: string, line: number) => {
                ctx.warn(message, { line, column: 0 });
            } : undefined;

            try {
                const result = transformCode(code, cfg.context, removeExcluded, id, report, getMapMode(ctx), jsxInput, countsAllLineEnds(ctx));
                if (result && keys) {
                    keys.changed = true;
                }

                return hookResult(result);
            } catch (e) {
                if (e && typeof e.line === "number" && ctx && typeof ctx.error === "function") {
                    // Fail the build, pointing at the module and line
                    ctx.error(e.message, { line: e.line, column: 0 });
                }

                throw e;
            }
        },

        shouldTransformCachedModule: {
            // Before the other plugins, as the first one that returns a value other than null (such
            // as @rollup/plugin-commonjs, which returns false) decides for all of them
            order: "pre",
            handler(module: { id: string, meta?: { [name: string]: any } }) {
                // A module restored from rollup's cache (such as in watch mode, or when a build passes
                // the cache of an earlier build) is transformed again when the build processes it with
                // other definitions (or another jsx option) than the build that cached it, or when only
                // one of them processes it. Rollup already does so in watch mode when the config file
                // changes (see addWatchFile)
                const meta = module.meta && module.meta[PLUGIN_NAME];
                const keys: IModuleMeta = meta && typeof meta === "object" ? meta : {};
                const stored = Object.prototype.hasOwnProperty.call(keys, slot);
                const processed = isProcessed(this, module.id);
                if (processed ? !stored || keys[slot] === null || keys[slot] !== getKey(this) : stored) {
                    return true;
                }

                // Also when it was processed by a plugin after the last one of this build, which is
                // no longer there to ask for it
                if (Object.keys(keys).some((name) => Number(name) >= slotCount)) {
                    return true;
                }

                // rollup-plugin-typescript2 forgets the code of the modules at the start of each build, and
                // type-checks all of the modules at its end: it reads the ones that were not transformed
                // again from disk, with all of their blocks, which may not compile together (such as a
                // name that is declared in both the #ifdef and the #else branch)
                if (beforeTypeScript2 && keys.changed) {
                    return true;
                }

                // Leave it to the other plugins (false would stop them from asking for it)
                return null;
            }
        },

        moduleParsed(info: { id: string }) {
            // Also called for the modules restored from rollup's cache, which are not transformed again
            modulesParsed = true;
            if (!groupMatched && options.sourceGroup && processFiles) {
                if (!filter(info.id)) {
                    filteredIds.push(info.id);
                } else if (isInSourceGroup(info.id, getConfig(this))) {
                    groupMatched = true;
                    filteredIds = [];
                }
            }
        },

        buildEnd(error?: Error) {
            // Not when no module was parsed, as the modules of the group may then not be requested yet (the
            // Vite dev server calls this hook when it is closed)
            const cfg = config;
            if (!error && modulesParsed && !groupMatched && processFiles && cfg && cfg.groupFolders && typeof this.warn === "function") {
                const folders = cfg.groupFolders.join(", ");
                if (filteredIds.some((id) => isInSourceGroup(id, cfg))) {
                    this.warn(`No module of the build was processed for source group "${options.sourceGroup}": ` +
                        `the modules of its folders (${folders}) do not match the include / exclude patterns`);
                } else {
                    // Such as when rollup bundles the JavaScript that tsc wrote to another folder
                    this.warn(`No module of the build is in source group "${options.sourceGroup}", so no module was processed: ` +
                        `the modules must be loaded from its folders (${folders})`);
                }
            }

            filteredIds = [];
        },

        renderChunk(code: string, chunk: any, outputOptions?: any) {
            if (!processBundle) {
                return null;
            }

            // With output.compact, rollup joins the code of the modules without line breaks, so the
            // first line of a module may follow other code
            const moduleStarts = outputOptions && outputOptions.compact ? getModuleStarts(code, chunk && chunk.modules) : undefined;

            // Only generate a source map for an output with source maps
            return hookResult(cleanCode(code, chunk.fileName, sourceMap && (!outputOptions || !!outputOptions.sourcemap), moduleStarts, countsAllLineEnds(this)));
        }
    };

    return plugin;
}
