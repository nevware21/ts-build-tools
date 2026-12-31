/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import MagicString from "magic-string";
import type { SourceMap } from "magic-string";
import { addDefinitionGroups, convertFile, findRepoRoot, getLines, isCommentedOut, isDirective, LineEnding, parseConfigText, undefSrc } from "@nevware21/ts-preproc";
import type { ILine, IStateContext, IPreProcFile, PreProcReporter } from "@nevware21/ts-preproc";
import { IProcessSourceOptions, IRollupPreProcOptions } from "./interfaces";

/**
 * The result of processing a source: the new code and a source map from the input to it.
 */
export interface IProcessResult {
    /**
     * The new code.
     */
    code: string;

    /**
     * The source map from the input to the new code (a magic-string `SourceMap`), or `null` when the
     * `sourceMap` option is `false`.
     */
    map: SourceMap | null;
}

/**
 * The plugin options resolved against the config file, once per build.
 * Not part of the public package API.
 */
export interface IResolvedConfig {
    /**
     * Absolute path of the config file, or `null` when no `configFile` is set.
     */
    cfgPath: string | null;

    /**
     * The definitions to apply.
     */
    context: IStateContext;

    /**
     * Absolute folders of the `sourceGroup`, or `null` when no `sourceGroup` is set.
     */
    groupFolders: string[] | null;

    /**
     * The real paths (with symbolic links and junctions resolved) of the `groupFolders`, or `null`
     * when no `sourceGroup` is set.
     */
    groupRealFolders: string[] | null;

    /**
     * The `groupFolders` whose real path could not be found when the build started (such as a
     * folder that is created during the build, or a link to one), which `isInSourceGroup` resolves
     * again until their real path is found (and added to `groupRealFolders`).
     */
    unresolvedFolders?: string[];

    /**
     * The real paths found by `isInSourceGroup` during the build, by path (`null` when the path
     * cannot be resolved).
     */
    realPaths?: { [name: string]: string | null };

    /**
     * The names in the folders that `isInSourceGroup` listed during the build, by folder, without the
     * ones that are links.
     */
    folderNames?: { [folder: string]: { [name: string]: boolean } };

    /**
     * Problems found in the configuration that do not stop the build, such as a `sourceGroup`
     * folder that does not exist.
     */
    warnings: string[];
}

/**
 * Returns the absolute path of `options.configFile` (resolved against `options.cwd`), or `null`
 * when no config file is set.
 * Exported for the plugin; not part of the public package API.
 */
export function getConfigPath(options: IProcessSourceOptions): string | null {
    return options.configFile ? path.resolve(options.cwd || process.cwd(), options.configFile) : null;
}

/**
 * Reads and parses a ts-preproc JSON config file, as the ts-preproc CLI does.
 */
function readConfigFile(configFile: string, cwd?: string): { cfg: IPreProcFile, cfgPath: string } {
    const cfgPath = getConfigPath({ configFile, cwd });

    if (!fs.existsSync(cfgPath)) {
        throw new Error(`[rollup-pre-proc] Config file not found: ${cfgPath}`);
    }

    let cfg: IPreProcFile;
    try {
        cfg = parseConfigText(fs.readFileSync(cfgPath, "utf-8"));
    } catch (e) {
        throw new Error(`[rollup-pre-proc] Unable to parse config file: ${cfgPath} - ${(e as Error).message}`);
    }

    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
        throw new Error(`[rollup-pre-proc] The config file is not an object: ${cfgPath}`);
    }

    return { cfg, cfgPath };
}

/**
 * Returns `true` when there is a definition group name (a name that is not empty).
 */
function hasGroupNames(groups: string | string[] | undefined): boolean {
    return (Array.isArray(groups) ? groups : (groups || "").split(",")).some((name) => !!(name || "").trim());
}

/**
 * Builds the processing context from the options and the config file (if any), adding a warning for
 * each definition group that is not in the config file. Throws an error when definition groups are
 * passed without a config file.
 */
function createContext(options: IProcessSourceOptions, config: { cfg: IPreProcFile, cfgPath: string } | null, warnings: string[]): IStateContext {
    const defs: { [key: string]: any } = {};

    if (!config && hasGroupNames(options.definitionGroups)) {
        throw new Error(`[rollup-pre-proc] The definitionGroups option ("${String(options.definitionGroups)}") requires a configFile`);
    }

    if (config) {
        const groupNames = hasGroupNames(options.definitionGroups) ? options.definitionGroups : config.cfg.default && config.cfg.default.definition;

        // As with the ts-preproc CLI, a later group only sets a name that is not already set to a truthy value
        addDefinitionGroups(defs, config.cfg, groupNames).forEach((name) => {
            warnings.push(`Definition group "${name}" was not found in the definitions of config file: ${config.cfgPath}`);
        });
    }

    // Direct definitions override config file definitions
    if (options.definitions) {
        Object.assign(defs, options.definitions);
    }

    return { defs };
}

/**
 * Resolves the folders listed for `options.sourceGroup` in the config file's `groups` map to
 * absolute paths. As with the ts-preproc CLI, each folder is appended to the git repo root that
 * contains `cwd` (so a leading `/` does not make it absolute); the config's `repoRoot` (resolved
 * against `cwd`) is only used when `cwd` is not inside a git repo. A warning is added for each
 * folder that does not exist.
 */
function getGroupFolders(options: IRollupPreProcOptions, config: { cfg: IPreProcFile, cfgPath: string } | null, warnings: string[]): string[] | null {
    const sourceGroup = options.sourceGroup;
    if (!sourceGroup) {
        return null;
    }

    if (!config) {
        throw new Error(`[rollup-pre-proc] The sourceGroup option ("${sourceGroup}") requires a configFile`);
    }

    const groups = config.cfg.groups || {};
    if (!Object.prototype.hasOwnProperty.call(groups, sourceGroup)) {
        throw new Error(`[rollup-pre-proc] Source group "${sourceGroup}" was not found in the groups of config file: ${config.cfgPath}`);
    }

    const folders = groups[sourceGroup];
    if (!Array.isArray(folders) || folders.some((folder) => typeof folder !== "string")) {
        throw new Error(`[rollup-pre-proc] Source group "${sourceGroup}" must be an array of folder names in config file: ${config.cfgPath}`);
    }

    const baseDir = path.resolve(options.cwd || process.cwd());
    let repoRoot = findRepoRoot(baseDir, true);
    if (!repoRoot) {
        if (config.cfg.repoRoot && typeof config.cfg.repoRoot !== "string") {
            throw new Error(`[rollup-pre-proc] The repoRoot of config file is not a string: ${config.cfgPath}`);
        }

        repoRoot = config.cfg.repoRoot || ".";
    }

    repoRoot = path.resolve(baseDir, repoRoot);

    return folders.map((folder) => {
        const groupFolder = path.resolve(path.join(repoRoot, folder));
        if (!fs.existsSync(groupFolder)) {
            warnings.push(`Folder "${folder}" of source group "${sourceGroup}" was not found: ${groupFolder}`);
        }

        return groupFolder;
    });
}

/**
 * Reads the config file (if any) and resolves the definitions and source group folders.
 * Exported for the plugin and for testing; not part of the public package API.
 */
export function resolveConfig(options: IRollupPreProcOptions): IResolvedConfig {
    const config = options.configFile ? readConfigFile(options.configFile, options.cwd) : null;
    const warnings: string[] = [];
    const context = createContext(options, config, warnings);
    const groupFolders = getGroupFolders(options, config, warnings);
    const unresolvedFolders: string[] = [];
    const groupRealFolders = groupFolders ? groupFolders.map((folder) => {
        const real = tryRealPath(folder);
        if (!real) {
            unresolvedFolders.push(folder);
        }

        return real || realPath(folder);
    }) : null;

    return {
        cfgPath: config ? config.cfgPath : null,
        context,
        groupFolders,
        groupRealFolders,
        unresolvedFolders,
        warnings
    };
}

/**
 * Resolves the `unresolvedFolders` again, adding the real path of each one that can now be
 * resolved to the `groupRealFolders`.
 * @returns `true` when any of them was resolved
 */
function resolveUnresolvedFolders(config: IResolvedConfig): boolean {
    let found = false;
    if (config.unresolvedFolders && config.unresolvedFolders.length && config.groupRealFolders) {
        config.unresolvedFolders = config.unresolvedFolders.filter((folder) => {
            const real = tryRealPath(folder);
            if (real) {
                config.groupRealFolders.push(real);
                found = true;
            }

            return !real;
        });
    }

    return found;
}

/**
 * Returns the real path of a file or folder (with symbolic links and junctions resolved). For one
 * that does not exist (yet), it is the real path of its nearest folder that exists followed by the
 * rest of the path, or the path itself when none of its folders can be resolved.
 */
function realPath(name: string): string {
    let current = path.resolve(name);
    let rest = "";
    for (;;) {
        const real = tryRealPath(current);
        if (real) {
            return rest ? path.join(real, rest) : real;
        }

        const parent = path.dirname(current);
        if (parent === current) {
            return name;
        }

        rest = rest ? path.join(path.basename(current), rest) : path.basename(current);
        current = parent;
    }
}

/**
 * Returns the real path of a file or folder (with symbolic links and junctions resolved), or `null`
 * when it cannot be resolved (for example when it does not exist).
 */
function tryRealPath(name: string): string | null {
    try {
        return fs.realpathSync.native(name);
    } catch (e) {
        return null;
    }
}

/**
 * Returns `true` when the file is in its folder and is not a link itself, so its real path is that of
 * its folder followed by its name. Each folder is only listed once in a build, which is faster than
 * finding the real path of each of its modules. Returns `false` when this is not known, such as for a
 * file that was created after its folder was listed, or whose name is written in another case.
 */
function isRegularFile(file: string, config: IResolvedConfig): boolean {
    const folderNames = config.folderNames || (config.folderNames = {});
    const folder = path.dirname(file);
    let names = folderNames[folder];
    if (!names) {
        names = folderNames[folder] = Object.create(null);
        try {
            fs.readdirSync(folder, { withFileTypes: true }).forEach((entry) => {
                if (!entry.isSymbolicLink()) {
                    names[entry.name] = true;
                }
            });
        } catch (e) {
            // The folder cannot be listed, so the real path of each file is used
        }
    }

    return names[path.basename(file)] === true;
}

/**
 * Returns `true` when two paths are the same, ignoring the case on Windows.
 */
function isSamePath(path1: string, path2: string): boolean {
    let resolved1 = path.resolve(path1);
    let resolved2 = path.resolve(path2);
    if (process.platform === "win32") {
        resolved1 = resolved1.toLowerCase();
        resolved2 = resolved2.toLowerCase();
    }

    return resolved1 === resolved2;
}

/**
 * Returns `true` when two paths name the same file, also when one of them is reached through a
 * symbolic link or junction (ignoring the case on Windows).
 * Exported for the plugin and for testing; not part of the public package API.
 */
export function isSameFile(path1: string, path2: string): boolean {
    return isSamePath(path1, path2) || isSamePath(realPath(path.resolve(path1)), realPath(path.resolve(path2)));
}

/**
 * Builds the context that ts-preproc's `convertFile` takes (the definitions to apply) from the options,
 * reading the config file (if any) each time it is called. A definition group that is not in the
 * config file is written to `console.error`.
 * @param options - The options; only `configFile`, `cwd`, `definitionGroups` and `definitions` are used
 */
export function buildContext(options: IProcessSourceOptions): IStateContext {
    const warnings: string[] = [];
    const context = createContext(options, options.configFile ? readConfigFile(options.configFile, options.cwd) : null, warnings);
    warnings.forEach((warning) => console.error(`[rollup-pre-proc] ${warning}`));

    return context;
}

/**
 * Resolves the folders of `options.sourceGroup` to absolute paths, or returns `null` when no
 * `sourceGroup` is set (all files are eligible).
 * Exported for testing; not part of the public package API.
 */
export function resolveSourceGroupFolders(options: IRollupPreProcOptions): string[] | null {
    return resolveConfig(options).groupFolders;
}

/**
 * Returns the path of a module id without its query (see `stripQuery`) and, on Windows, without the
 * `\\?\` prefix of a long path, which other paths (such as the group folders and the `include` /
 * `exclude` patterns) do not have: so `\\?\C:\src\a.ts` is `C:\src\a.ts`, and
 * `\\?\UNC\server\share\a.ts` is `\\server\share\a.ts`.
 * Exported for the plugin and for testing; not part of the public package API.
 */
export function getModulePath(id: string): string {
    let file = stripQuery(id);
    if (process.platform === "win32" && /^[\\/]{2}\?[\\/]/.test(file)) {
        file = /^UNC[\\/]/i.test(file.substring(4)) ? "\\\\" + file.substring(8) : file.substring(4);
    }

    return file;
}

/**
 * Returns `true` when the module `id` is located inside one of the `folders`.
 * Any query string on the id (e.g. `?commonjs-proxy`) is ignored, and an id that is not an absolute
 * path (such as a virtual module) is not inside any folder.
 * Exported for testing; not part of the public package API.
 */
export function isInFolders(id: string, folders: string[]): boolean {
    const file = getModulePath(id);

    return path.isAbsolute(file) && isPathInFolders(path.resolve(file), folders);
}

/**
 * Returns `true` when the absolute path `file` is located inside one of the `folders`.
 */
function isPathInFolders(file: string, folders: string[]): boolean {
    return folders.some((folder) => {
        const rel = path.relative(folder, file);
        return !!rel && rel !== ".." && rel.indexOf(".." + path.sep) !== 0 && !path.isAbsolute(rel);
    });
}

/**
 * Returns `true` when the module `id` is located inside one of the folders of the source group (or
 * when no `sourceGroup` is set). When the paths do not match, the id is also compared with the real
 * paths of the folders, as the folders or `cwd` may be reached through a symbolic link, junction or
 * substituted drive. Then, as the module itself or any of its folders may also be reached through
 * a link (rollup only resolves a link to the module file itself, unless `preserveSymlinks` is set),
 * the module path and then each of its folders is resolved, and the path through the resolved one
 * is compared with the real paths of the folders, until a path without a link is found. So a module
 * is matched, whichever way it is reached, when its path goes through a group folder. A group folder
 * that could not be resolved when the build started (such as one that is created during the build)
 * is resolved again when a module does not match, until it is found. An id that is not an absolute
 * path (such as a virtual module) is never inside a group folder.
 * Exported for the plugin and for testing; not part of the public package API.
 */
export function isInSourceGroup(id: string, config: IResolvedConfig): boolean {
    if (!config.groupFolders) {
        return true;
    }

    const realFolders = config.groupRealFolders || config.groupFolders;
    let file = getModulePath(id);
    if (!path.isAbsolute(file)) {
        return false;
    }

    file = path.resolve(file);
    if (isPathInFolders(file, config.groupFolders) || isPathInFolders(file, realFolders)) {
        return true;
    }

    if (resolveUnresolvedFolders(config) && isPathInFolders(file, realFolders)) {
        return true;
    }

    const realPaths = config.realPaths || (config.realPaths = {});
    let current = file;
    let rest = "";
    if (isRegularFile(file, config)) {
        // Only its folders may be links, which are resolved once for all of their modules
        current = path.dirname(file);
        rest = path.basename(file);
    }

    for (;;) {
        let real = realPaths[current];
        if (real === undefined) {
            real = realPaths[current] = tryRealPath(current);
        }

        if (real) {
            if (isSamePath(real, current)) {
                // There is no link in this path
                return false;
            }

            if (isPathInFolders(rest ? path.join(real, rest) : real, realFolders)) {
                return true;
            }
        }

        const parent = path.dirname(current);
        if (parent === current) {
            return false;
        }

        rest = rest ? path.join(path.basename(current), rest) : path.basename(current);
        current = parent;
    }
}

/**
 * Removes any query string (e.g. `?commonjs-proxy`) from a module id. The `?` of the `\\?\` prefix of
 * a Windows long path (such as `\\?\C:\src\a.ts`) does not start a query.
 * Exported for the plugin; not part of the public package API.
 */
export function stripQuery(id: string): string {
    const queryIdx = id.indexOf("?", /^[\\/]{2}\?[\\/]/.test(id) ? 4 : 0);

    return queryIdx >= 0 ? id.substring(0, queryIdx) : id;
}

/**
 * Writes a value of the definitions as text for `getTransformKey`, so that two values that an `#if`
 * expression can tell apart are written differently: unlike JSON, it keeps `undefined`, `NaN`,
 * `Infinity`, `-0`, a bigint, and the contents of a `RegExp`, `Date`, `Map` or `Set`. Throws an error
 * for a value that it cannot write, which is a function (whose text does not include the variables it
 * uses), a symbol, a value that refers to itself, an object with symbol keys, and an object other than
 * an array, a plain object (whose prototype is `Object.prototype` or `null`) or one of those classes.
 */
function writeKeyValue(value: any, parents: any[]): string {
    const type = typeof value;
    if (value === null || type === "undefined" || type === "boolean") {
        return String(value);
    }

    if (type === "number") {
        return value === 0 && 1 / value < 0 ? "-0" : String(value);
    }

    if (type === "string") {
        return JSON.stringify(value);
    }

    if (type === "function" || type === "symbol") {
        throw new Error("The value is a " + type);
    }

    if (type !== "object") {
        // A bigint
        return "<" + type + "> " + String(value);
    }

    if (parents.indexOf(value) >= 0) {
        throw new Error("The value refers to itself");
    }

    const getSymbols = (Object as any).getOwnPropertySymbols;
    if (getSymbols && getSymbols(value).length) {
        throw new Error("The object has symbol keys");
    }

    parents.push(value);
    const items: string[] = [];
    const proto = Object.getPrototypeOf(value);
    const tag = Object.prototype.toString.call(value);
    let text: string;
    if (Array.isArray(value)) {
        for (let lp = 0; lp < value.length; lp++) {
            items.push(writeKeyValue(value[lp], parents));
        }

        text = "[" + items.join(",") + "]";
    } else if (proto === Object.prototype || proto === null) {
        Object.keys(value).forEach((name) => {
            items.push(JSON.stringify(name) + ":" + writeKeyValue(value[name], parents));
        });

        text = "{" + items.join(",") + "}";
    } else if (tag === "[object RegExp]" || tag === "[object Date]") {
        text = "<" + tag + "> " + (tag === "[object Date]" ? String(value.getTime()) : String(value));
    } else if (tag === "[object Map]" || tag === "[object Set]") {
        value.forEach((item: any, key: any) => {
            items.push(tag === "[object Map]" ? writeKeyValue(key, parents) + "=>" + writeKeyValue(item, parents) : writeKeyValue(item, parents));
        });

        text = "<" + tag + "> [" + items.join(",") + "]";
    } else {
        throw new Error("The value is an object of another class: " + tag);
    }

    parents.pop();

    return text;
}

/**
 * Returns a text that is the same for the same definitions, `removeExcluded`, `sourceMap` and `jsx`
 * (whether rollup's jsx option is set, see `transformCode`): the values that change the result of the
 * transform. The plugin keeps it in the meta-data of each module it transforms, so a module that rollup
 * restores from its cache is transformed again when they differ. It is a hash, so the cache does not
 * contain the values of the definitions (once for each module). Returns `null` when the definitions
 * cannot be written as text (see `writeKeyValue`), such as a function or a value that refers to itself,
 * so such a module is always transformed again.
 * Exported for the plugin and for testing; not part of the public package API.
 */
export function getTransformKey(context: IStateContext, removeExcluded: boolean, sourceMap = true, jsx = false): string | null {
    try {
        const text = "removeExcluded:" + removeExcluded + ",sourceMap:" + sourceMap + ",jsx:" + jsx + ",defs:" + writeKeyValue(context.defs, []);
        return crypto.createHash("sha256").update(text).digest("hex");
    } catch (e) {
        return null;
    }
}

/**
 * Returns `true` when the line (without its line ending) is a preprocessor comment: a line that was
 * commented out by ts-preproc (`//#:`) or a directive.
 */
function isPreProcComment(line: string): boolean {
    return isCommentedOut(line) || isDirective(line);
}

/**
 * Returns the positions in the code of a chunk at which the code of one of its modules starts with a
 * preprocessor comment after other code on the same line, as when rollup joins the code of the modules
 * without line breaks (`output.compact`). The modules are looked for by their code (the `code` of
 * rollup's rendered modules), in their order in the chunk, and one that is not found (such as when an
 * earlier plugin changed its code in the chunk) is skipped. The other modules, which have no comment
 * to remove, are not looked for, as that is slow for a large chunk (which may be a single line).
 * Exported for the plugin and for testing; not part of the public package API.
 */
export function getModuleStarts(code: string, modules: { [id: string]: { code?: string | null } } | null | undefined): number[] {
    const starts: number[] = [];
    let pos = 0;
    if (modules) {
        Object.keys(modules).forEach((id) => {
            const moduleCode = modules[id] && modules[id].code;
            const idx = moduleCode && isPreProcComment(/^[^\r\n]*/.exec(moduleCode)[0]) ? code.indexOf(moduleCode, pos) : -1;
            if (idx >= 0) {
                const prev = idx > 0 ? code.charAt(idx - 1) : "\n";
                if (prev !== "\n" && prev !== "\r") {
                    starts.push(idx);
                }

                pos = idx + moduleCode.length;
            }
        });
    }

    return starts;
}

/**
 * Returns the exclusive end index of a line including its line ending characters,
 * derived from the start index of the next line (or total source length for the last line).
 */
function lineEndIdx(lines: ILine[], i: number, totalLen: number): number {
    return i + 1 < lines.length ? lines[i + 1].idx : totalLen;
}

/**
 * A change of the code: the text from `from` up to `to` is replaced with `text` (or `text` is inserted
 * at `from` when they are the same).
 */
interface IEdit {
    from: number;
    to: number;
    text: string;
}

/**
 * Matches the ends of a line that MagicString does not count as one, as it only counts an LF (which is
 * also the end of a CR LF): a CR, a line separator and a paragraph separator.
 */
const OTHER_LINE_ENDS_REGEX = /\r(?!\n)|[\u2028\u2029]/g;

/**
 * Applies the edits to the code.
 */
function applyEdits(code: string, edits: IEdit[]): MagicString {
    const ms = new MagicString(code);
    edits.forEach((edit) => {
        if (edit.from === edit.to) {
            ms.prependRight(edit.from, edit.text);
        } else if (edit.text) {
            // Unlike overwrite, this keeps the text that was inserted in front of it
            ms.update(edit.from, edit.to, edit.text);
        } else {
            ms.remove(edit.from, edit.to);
        }
    });

    return ms;
}

/**
 * Returns the edits for the copy of the code that has an LF in place of each of the other ends of a line
 * (see `createResult`). They only differ where the edits remove all of the text between a CR and an LF, which
 * become a CR LF, so one end of a line, while the copy would have two: its first one is then removed too.
 * @param edits - The edits of the code, in increasing order
 */
function getLfEdits(code: string, edits: IEdit[]): IEdit[] {
    const lfEdits = edits.map((edit) => {
        return { from: edit.from, to: edit.to, text: edit.text.replace(OTHER_LINE_ENDS_REGEX, "\n") };
    });

    // The first of the edits that follow each other, and whether they only remove text
    let first = 0;
    let isRemoved = true;
    edits.forEach((edit, idx) => {
        if (idx && edits[idx - 1].to !== edit.from) {
            first = idx;
            isRemoved = true;
        }

        isRemoved = isRemoved && !edit.text;

        const next = edits[idx + 1];
        const from = edits[first].from;
        if (isRemoved && (!next || next.from !== edit.to) && code.charAt(edit.to) === "\n" && code.charAt(from - 1) === "\r") {
            lfEdits[first].from--;
        }
    });

    return lfEdits;
}

/**
 * Returns the length of the text that a character of a line has at the end of `text`: 1 for the character
 * itself, 3 when it is URL encoded (as ts-preproc does for some characters of a commented out line), or 0
 * when the text ends with something else.
 */
function getCharLength(text: string, end: number, ch: string): number {
    if (end > 0 && text.charAt(end - 1) === ch) {
        return 1;
    }

    return /[@#%]/.test(ch) && end > 2 && text.substring(end - 3, end) === encodeURIComponent(ch) ? 3 : 0;
}

/**
 * Replaces a line's original text (`orgValue`) with its new text (`value`), editing only the parts
 * that differ so the unchanged characters keep their exact source map positions. A zero-length
 * edit (such as commenting out an empty line) becomes an insert.
 * @param restored - The line without the `//#:` (if any), whose code is at the end of both texts, where
 * ts-preproc may have encoded some of its characters
 */
function replaceLine(edits: IEdit[], line: ILine, restored: string) {
    const org = line.orgValue;
    const value = line.value;
    const codeStart = /^\s*/.exec(restored)[0].length;
    const codeEdits: IEdit[] = [];

    // The code from its end, so what is left of the texts is the indentation and the //#:
    let orgLen = org.length;
    let valueLen = value.length;
    for (let lp = restored.length - 1; lp >= codeStart; lp--) {
        const ch = restored.charAt(lp);
        const orgChar = getCharLength(org, orgLen, ch);
        const valueChar = getCharLength(value, valueLen, ch);
        if (!orgChar || !valueChar) {
            // Such as when only the text after a line separator was restored
            break;
        }

        if (orgChar !== valueChar) {
            codeEdits.push({
                from: line.idx + orgLen - orgChar,
                to: line.idx + orgLen,
                text: value.substring(valueLen - valueChar, valueLen)
            });
        }

        orgLen -= orgChar;
        valueLen -= valueChar;
    }

    const maxLen = Math.min(orgLen, valueLen);
    let start = 0;
    while (start < maxLen && org.charCodeAt(start) === value.charCodeAt(start)) {
        start++;
    }

    let end = 0;
    while (end < maxLen - start && org.charCodeAt(orgLen - 1 - end) === value.charCodeAt(valueLen - 1 - end)) {
        end++;
    }

    const from = line.idx + start;
    const to = line.idx + orgLen - end;
    const text = value.substring(start, valueLen - end);
    if (from < to || text) {
        edits.push({ from, to, text });
    }

    for (let lp = codeEdits.length - 1; lp >= 0; lp--) {
        edits.push(codeEdits[lp]);
    }
}

/**
 * The result of `transformCode` and `cleanCode`, which also tells the plugin whether any code was
 * moved. Not part of the public package API.
 */
export interface ITransformResult extends IProcessResult {
    /**
     * `true` when code that is not commented out was moved (a removed line, a line restored from
     * `//#:`, or a commented out line whose code may still be used, such as in JSX, or that ends with a
     * CR only when that is not counted as the end of a line, see `transformCode`), so a `null` map
     * (which tells rollup that the code was not moved) would not match.
     * Otherwise commenting out a line only moves its code into the comment.
     */
    moved: boolean;
}

/**
 * Returns the result of applying the edits to the code.
 * @param allLineEnds - Whether the source map counts every end of a line, rather than only an LF
 */
function createResult(code: string, edits: IEdit[], id: string | undefined, sourceMap: boolean, moved: boolean, allLineEnds: boolean): ITransformResult {
    const ms = applyEdits(code, edits);
    let map: SourceMap | null = null;
    if (sourceMap) {
        // MagicString only counts an LF as the end of a line, so for a map that counts all of them it is
        // generated for a copy of the code that has an LF in place of each of the others. They are also
        // one character, so the positions of the edits (and the columns) are the same
        const lfCode = allLineEnds ? code.replace(OTHER_LINE_ENDS_REGEX, "\n") : code;
        const mapMs = lfCode === code ? ms : applyEdits(lfCode, getLfEdits(code, edits));

        // At word resolution (a mapping for each word and each other character), as the code of
        // each line is moved as a whole
        map = mapMs.generateMap({
            source: id,
            hires: "boundary",
            includeContent: true
        });
        if (mapMs !== ms) {
            map.sourcesContent = [ code ];
        }
    }

    return { code: ms.toString(), map, moved };
}

/**
 * Matches a commented out line whose code may still be used, as it can end the block comment or the
 * template literal that the line is in (or has an expression of that template literal), or a `//`
 * comment (as a line or paragraph separator does), so the code that follows was moved by the `//#:`.
 */
const USED_CODE_REGEX = /\*\/|`|\$\{|[\u2028\u2029]/;

/**
 * Matches the path of a JSX module.
 */
const JSX_REGEX = /\.[jt]sx$/i;

/**
 * Applies the directives to the code using an already built context. The problems that do not stop
 * the processing (such as an unknown directive) are passed to `report`, or written to `console.error`
 * when it is not set; an invalid `#if` expression throws an error with the `line` it was found on.
 * Exported for the plugin; not part of the public package API.
 * @param sourceMap - Whether to generate the source map, or `"moved"` to only generate it when the
 * position of any code changed: otherwise the `map` is `null`, as when no source map is generated
 * @param jsx - Whether the code may have JSX, also when the module is not a .jsx or .tsx module (such
 * as when rollup's `jsx` option is set)
 * @param allLineEnds - Whether the source map counts a CR, a line separator and a paragraph separator as
 * the end of a line, as Rollup 5.0.3 and later do, rather than only an LF, as the earlier versions do
 */
export function transformCode(code: string, context: IStateContext, removeExcluded: boolean, id?: string, report?: PreProcReporter, sourceMap: boolean | "moved" = true, jsx = false, allLineEnds = false): ITransformResult | null {
    const lines = getLines(code);

    // Restore any lines commented out (//#:) by an earlier ts-preproc pass, keeping the
    // original text in `orgValue` so the edits (and source map) are relative to `code`
    const restored = lines.map((line) => {
        line.value = undefSrc(line.value);
        return line.value;
    });

    // Comment out the excluded lines (modifies line.value in place)
    convertFile(context, lines, report);

    // The text of JSX has no comments, so the code of any commented out line of a .jsx or .tsx module
    // (or of any module, when the code may have JSX) may still be used
    const isJsx = jsx || (!!id && JSX_REGEX.test(getModulePath(id)));
    const edits: IEdit[] = [];
    let moved = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (removeExcluded && (line.value !== restored[i] || isDirective(restored[i]))) {
            // Remove mode: drop the directive lines and the excluded lines, including their line endings
            edits.push({ from: line.idx, to: lineEndIdx(lines, i, code.length), text: "" });
            moved = true;
        } else if (line.value !== line.orgValue) {
            // The code was moved when the line was restored from //#: (so it is not commented out), when
            // code of the commented out line may still be used (see USED_CODE_REGEX and isJsx), or when the
            // line ends with a CR only and the source maps only count an LF as the end of a line: the code
            // of the lines that follow it, up to the next LF, was then moved too
            const isRestored = !isCommentedOut(line.value);
            replaceLine(edits, line, restored[i]);
            moved = moved || isRestored || isJsx || USED_CODE_REGEX.test(line.value) || (!allLineEnds && line.ending === LineEnding.Mac);
        }
    }

    return edits.length ? createResult(code, edits, id, sourceMap === "moved" ? moved : sourceMap, moved, allLineEnds) : null;
}

/**
 * Removes the preprocessor comments from the code: the lines commented out by ts-preproc (`//#:`,
 * the lines that ts-preproc restores) and the directive lines. Directives are not evaluated and
 * commented out code is never restored. This is a plain text pass over each line, so a matching line
 * inside a multi-line string or template literal is removed too.
 * @param moduleStarts - The positions at which the code of a module starts after other code on the
 * same line (see `getModuleStarts`), in increasing order: the first line of such a module is removed
 * from that position (keeping its line ending) when it is a preprocessor comment.
 * @param allLineEnds - Whether the source map counts every end of a line (see `transformCode`)
 * Exported for the plugin and for testing; not part of the public package API.
 */
export function cleanCode(code: string, id?: string, sourceMap = true, moduleStarts?: number[], allLineEnds = false): ITransformResult | null {
    const lines = getLines(code);
    const starts = moduleStarts || [];
    const edits: IEdit[] = [];
    let next = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const end = line.idx + line.value.length;
        if (isPreProcComment(line.value)) {
            edits.push({ from: line.idx, to: lineEndIdx(lines, i, code.length), text: "" });
        } else {
            // The first line of a module that starts after other code on this line (output.compact)
            for (; next < starts.length && starts[next] < end; next++) {
                const start = starts[next];
                if (isPreProcComment(code.substring(start, end))) {
                    edits.push({ from: start, to: end, text: "" });
                    break;
                }
            }
        }

        // Skip the module starts of this line (after one that was removed)
        while (next < starts.length && starts[next] < lineEndIdx(lines, i, code.length)) {
            next++;
        }
    }

    // The lines after a removed line are moved
    return edits.length ? createResult(code, edits, id, sourceMap, true, allLineEnds) : null;
}

/**
 * Processes source code through ts-preproc directives entirely in memory.
 *
 * Returns `null` when the source requires no changes, otherwise returns an object
 * with the transformed `code` and a `map` (MagicString SourceMap) that maps the
 * output back to the original source for accurate source-map chaining in rollup.
 *
 * Any lines already commented out by the ts-preproc CLI (`//#:`) are restored before the
 * directives are applied. The config file (if any) is read on every call.
 *
 * Problems that do not stop the processing (such as an unknown directive, or a definition group
 * that is not in the config file) are written to `console.error`, the problems of the code with
 * their line number (as `(line N)`); an invalid `#if` expression throws an `Error` with the `line`
 * it was found on, and `definitionGroups` without a `configFile` throws an `Error`.
 *
 * @param code  - Original source code (from rollup's transform hook).
 * @param options - The definitions, removal mode and source map options (the plugin options may be
 * passed, but the ones that select the modules, such as `include` or `sourceGroup`, are not used).
 * @param id    - The module/file identifier, used as the source name in the generated map.
 */
export function processSource(
    code: string,
    options: IProcessSourceOptions,
    id?: string
): IProcessResult | null {
    const result = transformCode(code, buildContext(options), options.removeExcluded === true, id, undefined, options.sourceMap !== false);
    return result ? { code: result.code, map: result.map } : null;
}
