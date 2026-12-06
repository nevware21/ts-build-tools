/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import MagicString from "magic-string";
import { getLines, convertFile, undefSrc } from "@nevware21/ts-preproc";
import type { ILine, IStateContext, IPreProcFile } from "@nevware21/ts-preproc";
import { IRollupPreProcOptions } from "./interfaces";

// Matches ts-preproc directive lines: // #ifdef, // #ifndef, // #if, // #else, // #elif, // #endif, // #define, // #undef
const IS_DIRECTIVE = /^(\s*)\/\/\s{0,1}#([^:].*)$/;

// Matches lines that ts-preproc has commented out: //#:(name) or //#:
const IS_COMMENTED_OUT = /^(\s*)\/\/\s{0,1}#:(.*)$/;

function removeJsonComments(text: string): string {
    return text.replace(/(\s*\/\/\s*.*$)|(\s*$)/gm, "");
}

function removeJsonTrailingComma(text: string): string {
    return text.replace(/,(\s*[}\],])/g, "$1");
}

/**
 * Returns the exclusive end index of a line including its line ending characters,
 * derived from the start index of the next line (or total source length for the last line).
 */
function lineEndIdx(lines: ILine[], i: number, totalLen: number): number {
    return i + 1 < lines.length ? lines[i + 1].idx : totalLen;
}

/**
 * Reads and parses a ts-preproc JSON config file (JSON comments and trailing commas are allowed).
 */
function readConfigFile(configFile: string, cwd?: string): { cfg: IPreProcFile, cfgPath: string } {
    const cfgPath = cwd ? path.resolve(cwd, configFile) : path.resolve(configFile);

    if (!fs.existsSync(cfgPath)) {
        throw new Error(`[rollup-pre-proc] Config file not found: ${cfgPath}`);
    }

    const cfgText = fs.readFileSync(cfgPath, "utf-8");
    const cleaned = removeJsonTrailingComma(removeJsonComments(cfgText));

    return {
        cfg: JSON.parse(cleaned),
        cfgPath
    };
}

/**
 * Walks up from `startDir` looking for the folder that contains `.git`, matching how the
 * ts-preproc CLI locates the repo root. Returns `startDir` when no repo root is found.
 */
function findRepoRoot(startDir: string): string {
    let dir = startDir;
    while (!fs.existsSync(path.join(dir, ".git"))) {
        const parent = path.dirname(dir);
        if (parent === dir) {
            return startDir;
        }
        dir = parent;
    }

    return dir;
}

/**
 * Loads definitions from a ts-preproc JSON config file and returns them as a flat
 * key/value map.
 */
function loadConfigDefinitions(
    configFile: string,
    cwd?: string,
    definitionGroups?: string | string[]
): { [key: string]: any } {
    const { cfg } = readConfigFile(configFile, cwd);

    const defs: { [key: string]: any } = {};

    // Resolve which definition groups to load
    let groupNames: string[] = [];
    if (definitionGroups) {
        if (Array.isArray(definitionGroups)) {
            groupNames = definitionGroups;
        } else {
            groupNames = definitionGroups.split(",").map(s => s.trim()).filter(Boolean);
        }
    } else if (cfg.default && cfg.default.definition) {
        groupNames = cfg.default.definition.split(",").map(s => s.trim()).filter(Boolean);
    }

    groupNames.forEach(groupName => {
        const groupDefines = ((cfg.definitions || {})[groupName]) || {};
        Object.keys(groupDefines).forEach(key => {
            if (!(key in defs)) {
                defs[key] = groupDefines[key];
            }
        });
    });

    return defs;
}

/**
 * Builds the `IStateContext` used by `convertFile` from plugin options.
 * Exported so tests can inspect the resolved definition set.
 */
export function buildContext(options: IRollupPreProcOptions): IStateContext {
    const defs: { [key: string]: any } = {};

    if (options.configFile) {
        const cfgDefs = loadConfigDefinitions(
            options.configFile,
            options.cwd,
            options.definitionGroups
        );
        Object.assign(defs, cfgDefs);
    }

    // Direct definitions override config-file definitions
    if (options.definitions) {
        Object.assign(defs, options.definitions);
    }

    return { defs, states: [] };
}

/**
 * Resolves the folders listed for `options.sourceGroup` in the config file's `groups` map
 * to absolute paths. As with the ts-preproc CLI, the folders are relative to the config's
 * `repoRoot` (resolved against `options.cwd`), or to the enclosing git repo root when the
 * config does not define a `repoRoot`.
 *
 * Returns `null` when no `sourceGroup` is set (all files are eligible).
 * Exported for testing; not part of the public package API.
 */
export function resolveSourceGroupFolders(options: IRollupPreProcOptions): string[] | null {
    const sourceGroup = options.sourceGroup;
    if (!sourceGroup) {
        return null;
    }

    if (!options.configFile) {
        throw new Error(`[rollup-pre-proc] The sourceGroup option ("${sourceGroup}") requires a configFile`);
    }

    const { cfg, cfgPath } = readConfigFile(options.configFile, options.cwd);
    const groups = cfg.groups || {};
    if (!Object.prototype.hasOwnProperty.call(groups, sourceGroup)) {
        throw new Error(`[rollup-pre-proc] Source group "${sourceGroup}" was not found in the groups of config file: ${cfgPath}`);
    }

    const baseDir = path.resolve(options.cwd || process.cwd());
    const repoRoot = cfg.repoRoot ? path.resolve(baseDir, cfg.repoRoot) : findRepoRoot(baseDir);

    return (groups[sourceGroup] || []).map((folder) => path.resolve(repoRoot, folder));
}

/**
 * Returns `true` when the module `id` is located inside one of the `folders`.
 * Any query string on the id (e.g. `?commonjs-proxy`) is ignored.
 * Exported for testing; not part of the public package API.
 */
export function isInFolders(id: string, folders: string[]): boolean {
    const queryIdx = id.indexOf("?");
    const file = path.resolve(queryIdx >= 0 ? id.substring(0, queryIdx) : id);

    return folders.some((folder) => {
        const rel = path.relative(folder, file);
        return !!rel && rel !== ".." && rel.indexOf(".." + path.sep) !== 0 && !path.isAbsolute(rel);
    });
}

/**
 * Processes source code through ts-preproc directives entirely in memory.
 *
 * Returns `null` when the source requires no changes, otherwise returns an object
 * with the transformed `code` and a `map` (MagicString SourceMap) that maps the
 * output back to the original source for accurate source-map chaining in rollup.
 *
 * @param code  - Original source code (from rollup's transform or renderChunk hook).
 * @param options - Plugin options controlling definitions, removal mode, etc.
 * @param id    - The module/file identifier, used as the source name in the generated map.
 */
export function processSource(
    code: string,
    options: IRollupPreProcOptions,
    id?: string
): { code: string; map: any } | null {
    // Restore any //#: commented-out content from a previous pass
    const cleanCode = undefSrc(code);

    // Parse the cleaned source into line objects that carry position information
    const lines = getLines(cleanCode);

    // Build the processing context from the configured definitions
    const context = buildContext(options);

    // Run the preprocessor in comment-out mode (modifies line.value in place)
    const changed = convertFile(context, lines);

    if (!changed && cleanCode === code) {
        // Nothing to do
        return null;
    }

    const ms = new MagicString(cleanCode);

    if (options.removeExcluded) {
        // Remove mode: strip directive lines AND any lines that were commented out
        lines.forEach((line, i) => {
            if (IS_DIRECTIVE.test(line.value) || IS_COMMENTED_OUT.test(line.value)) {
                const end = lineEndIdx(lines, i, cleanCode.length);
                if (line.idx < end) {
                    ms.remove(line.idx, end);
                }
            }
        });
    } else if (changed) {
        // Comment-out mode: overwrite only lines whose content was modified
        lines.forEach(line => {
            if (line.value !== line.orgValue) {
                ms.overwrite(line.idx, line.idx + line.len, line.value);
            }
        });
    }
    // If !changed but cleanCode !== code, MagicString has no operations and
    // ms.toString() returns cleanCode — the undefSrc-restored content.

    return {
        code: ms.toString(),
        map: ms.generateMap({
            source: id,
            hires: true,
            includeContent: true
        })
    };
}
