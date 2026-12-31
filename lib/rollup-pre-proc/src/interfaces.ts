/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * The options of `processSource` (and `buildContext`): the definitions to apply, how the excluded
 * code is handled and whether a source map is generated. The plugin options include them.
 */
export interface IProcessSourceOptions {
    /**
     * Path to a ts-preproc JSON config file, read as the ts-preproc CLI reads it (it may contain
     * comments and trailing commas). Its `definitions` and `default` sections are used, and (by the
     * plugin) its `groups` and `repoRoot` for the `sourceGroup`.
     * The plugin reads the file at the start of each build, and in watch mode a change to it
     * re-processes the affected modules. When it changes without a new build starting (such
     * as in the Vite dev server), it is read again before the next module is processed. The plugin
     * only reads it (and checks the options that need it) when `processFiles` is on.
     */
    configFile?: string;

    /**
     * Working directory used to resolve `configFile`, to locate the git repo root, to
     * resolve the config file's `repoRoot` and to resolve relative `include` / `exclude`
     * patterns. Defaults to `process.cwd()`. There is no option for the CLI's `-R` repo root
     * (see `sourceGroup`).
     */
    cwd?: string;

    /**
     * Definition group name(s) to load from the config file's `definitions` map.
     * May be a single string, a comma-separated string, or an array of strings.
     * When omitted, falls back to the `default.definition` field in the config file.
     *
     * As with the ts-preproc CLI, when several groups define the same name the first truthy
     * value is used (or the last value, when none of them is truthy). A group that is not in the
     * config file is reported (as a rollup warning by the plugin).
     *
     * Requires `configFile`: an error is thrown when a group name is set without one (by the plugin,
     * when `processFiles` is on).
     */
    definitionGroups?: string | string[];

    /**
     * Symbol definitions applied directly by the plugin. Keys are symbol names and
     * values are their runtime values (`true` for simple presence checks, or any
     * JSON-compatible value for expression checks like `//# if VERSION > 2`).
     *
     * When a `configFile` is also provided, these definitions are merged on top of
     * config-file definitions, so they take priority.
     */
    definitions?: { [key: string]: any };

    /**
     * Controls how per-file processing handles code in excluded blocks.
     *
     * - `false` (default): Excluded lines are commented out with a `//#:` prefix,
     *   preserving the original structure for later restoration or inspection.
     * - `true`: Excluded lines and all preprocessor directive lines (`//#ifdef`,
     *   `//#endif`, etc.) are completely removed from the output.
     *
     * **Note:** Removal mode is irreversible within the plugin pipeline — use it
     * when the output must not contain any preprocessing artifacts.
     */
    removeExcluded?: boolean;

    /**
     * When `false`, no source maps are generated for the changes, which is faster for large files
     * (the `map` of the `processSource` result is then `null`). A module whose lines are only
     * commented out keeps its mappings (the plugin returns a `null` map, as the code is not moved),
     * while for a module whose code is moved (removed lines, lines restored from `//#:`, commented out
     * lines that end with a CR only (before Rollup 5.0.3) or whose code may still be used (such as in a
     * `.jsx` or `.tsx` module, or any module when rollup's `jsx` option is set), or the `processBundle`
     * cleanup of a chunk) the plugin leaves the map out of its result: in a build with source maps, rollup
     * then has no mappings for it and reports a `SOURCEMAP_BROKEN` warning.
     * Default: `true`. The source maps have a mapping for each word and each other character, as the
     * code of each line is moved as a whole. With Rollup 4.55 or later, the plugin also does not generate
     * them for a module whose code is not moved, as its mappings are then already correct (except in the
     * Vite dev server, and when the build has more than one instance of the plugin, as a later one may
     * restore the lines that an earlier one commented out), and with any version for the `processBundle`
     * cleanup of an output without source maps.
     */
    sourceMap?: boolean;
}

/**
 * Options for the rollup-pre-proc plugin.
 */
export interface IRollupPreProcOptions extends IProcessSourceOptions {
    /**
     * Source group name to look up in the config file's `groups` map. When set, the
     * `transform` hook only processes modules located inside the folders listed for this
     * group (in addition to the `include` / `exclude` filters).
     *
     * As with the ts-preproc CLI, each group folder is appended to the git repo root that
     * contains `cwd` (the closest folder with a `.git`, looking at most 11 folders up; a leading
     * `/` does not make the folder absolute). When `cwd` is not inside a git repo, the folders are
     * appended to the config file's `repoRoot` (resolved against `cwd`) instead, or to `cwd` when the
     * config file has no `repoRoot`. There is no option for the CLI's `-R` repo root: set `cwd` to the `-R` folder when
     * it is the git repo root or is not inside a git repo (outside a git repo the config file's
     * `repoRoot` is used before `cwd`, so it must be missing or resolve to the same folder). Folders are matched as plain paths
     * (not glob patterns, unlike the CLI for a folder that does not exist), and a warning is
     * reported for each folder that does not exist when the build starts (the modules of a folder
     * created during the build are still matched). A module is processed when its path goes
     * through a group folder, also when the module, one of its folders, `cwd` or a group folder is
     * reached through a symbolic link or junction; a module whose id is not an absolute path (such
     * as a virtual module) is not. The modules are matched by the path that rollup loads them from,
     * so the JavaScript that `tsc` wrote to another folder is not in a group of the TypeScript
     * sources (use `include` for it); a warning is reported at the end of a build in which no module
     * is in the group, or none of them matches the `include` / `exclude` patterns.
     *
     * Requires `configFile`; an error is thrown when the group is not defined in the config,
     * or is not an array of folder names (when `processFiles` is on, as the config file is not read
     * otherwise).
     * Unlike the CLI, this does not fall back to the config's `default.group`, so all files
     * matching `include` / `exclude` are processed when this is not set.
     */
    sourceGroup?: string;

    /**
     * When `true`, apply preprocessing to individual source files via rollup's
     * `transform` hook. Default: `true`.
     */
    processFiles?: boolean;

    /**
     * When `true`, remove the remaining preprocessor comments from each output chunk via
     * rollup's `renderChunk` hook: the directive lines (`//#ifdef`, `//#endif`, etc.) and the
     * lines commented out with `//#:` (by the per-file pass or by the ts-preproc CLI).
     * Default: `false`.
     *
     * This is a cleanup pass only: it does not evaluate any directives and never restores
     * commented out code. Code from modules that were not processed per file (for example
     * ones outside `include` or the `sourceGroup`) keeps all of its branches. It is a plain
     * text pass over each line of the chunk, so a matching line inside a multi-line string or
     * template literal is removed too, including in code from dependencies. With `output.compact`,
     * where rollup joins the code of the modules without line breaks, the first line of a module
     * that follows other code is also removed when it is such a comment.
     */
    processBundle?: boolean;

    /**
     * File patterns to include when `processFiles` is `true`.
     * Accepts strings (glob patterns), `RegExp` instances, or arrays of either. Relative
     * patterns are resolved against `cwd`. The patterns are matched against the module id without
     * its query (such as `?commonjs-proxy`), and on Windows without the `\\?\` prefix of a long
     * path, as text, so the case must match and symbolic links are not resolved (the `sourceGroup`
     * folders, by contrast, are matched through symbolic links, and on Windows ignoring the case).
     * Default: the `.ts`, `.tsx`, `.js` and `.jsx` files in any folder.
     */
    include?: string | RegExp | ReadonlyArray<string | RegExp>;

    /**
     * File patterns to exclude when `processFiles` is `true`, matched in the same way as
     * `include`. Default: the files in any `node_modules` folder; setting this replaces the
     * default. A package linked into `node_modules` (such as a workspace package) and imported by
     * its name is usually not excluded by default, as the resolver that finds it (such as
     * `@rollup/plugin-node-resolve`) resolves the link to the real path of the package (unless
     * `preserveSymlinks` is set), which is not in a `node_modules` folder.
     */
    exclude?: string | RegExp | ReadonlyArray<string | RegExp>;
}
