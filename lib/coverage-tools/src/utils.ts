/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { arrForEach, arrIncludes, strEndsWith, strLeft, strLower, strRight, strSubstring } from "@nevware21/ts-utils";

// Removes the comma before a "}", "]" or another comma, but not one inside a JSON string (which is
// matched first, and kept). The lint rule reports the nested repeats of the string, but they don't backtrack,
// as each part ends at a character that it cannot match (a "\" or the last quote). They match the text between
// two escapes at once, as matching a very long string one character at a time runs out of stack. The last quote
// is optional, as a string without it (such as in a file that was not completely written) would otherwise be
// searched again from each of its quotes
export function removeJsonTrailingComma(text: string): string {
    // eslint-disable-next-line security/detect-unsafe-regex
    return text.replace(/("[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*"?)|,(\s*[}\],])/g, (match: string, str: string, after: string) => str || after);
}

// Removes the "//" comments and the whitespace at the end of the lines, but not a "//" inside a JSON
// string (such as in a URL), which is matched first and kept (see removeJsonTrailingComma)
export function removeComments(text: string): string {
    // eslint-disable-next-line security/detect-unsafe-regex
    return text.replace(/("[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*"?)|(\s*\/\/.*$)|(\s*$)/gm, (match: string, str: string) => str || "");
}

// Helper to load a json blob from a .json file, which may have comments and trailing commas
export function getJson(fileName: string) {
    let text = fs.readFileSync(fileName, "utf-8");
    if (text.charCodeAt(0) === 0xFEFF) {
        // The byte order mark that some editors add, which JSON does not allow
        text = strSubstring(text, 1);
    }

    try {
        // The coverage files are JSON
        return JSON.parse(text);
    } catch (e) {
        // The comments first, as a trailing comma may be followed by one
        return JSON.parse(removeJsonTrailingComma(removeComments(text)));
    }
}

/**
 * Returns whether the entry of a folder is a file or a folder, using what it links to for a symbolic link
 * (or a junction on Windows). Returns `null` for anything else, such as a link to a path that doesn't exist.
 */
function getEntryType(entry: fs.Dirent, fullPath: string): "file" | "folder" | null {
    let info: fs.Dirent | fs.Stats = entry;
    if (entry.isSymbolicLink()) {
        try {
            info = fs.statSync(fullPath);
        } catch (e) {
            return null;
        }
    }

    return info.isDirectory() ? "folder" : (info.isFile() ? "file" : null);
}

/**
 * Returns the entries of a folder, or none when it was removed after it was found.
 */
function getEntries(folder: string, isRoot: boolean): fs.Dirent[] {
    try {
        return fs.readdirSync(folder, { withFileTypes: true });
    } catch (e) {
        if (isRoot || e.code !== "ENOENT") {
            throw e;
        }

        return [];
    }
}

/**
 * Returns the real path to compare with that of another folder. On Windows, the real path of a link has the
 * letter case that the link was created with, which may not be that of the folder.
 */
function getPathKey(realPath: string): string {
    return path.sep === "\\" ? strLower(realPath) : realPath;
}

/**
 * Finds the files with the name in a folder and all of its sub folders. As a glob pattern does by default,
 * it follows the links to other folders and skips the files and folders whose name starts with a ".".
 * @param rootPath - The folder to search
 * @param fileName - The name of the files to find
 * @returns The path of each file relative to the `rootPath`, with forward slashes, starting with the files
 * that are the fewest folders below it
 */
export function findFiles(rootPath: string, fileName: string): string[] {
    const files: string[] = [];

    // The folders to read (each sub folder is added when it is found), with their real path and the real
    // paths (see getPathKey) of the folders that they were found in
    const folders = [ { prefix: "", realPath: fs.realpathSync(rootPath), parents: [] as string[] } ];
    for (let idx = 0; idx < folders.length; idx++) {
        const folder = folders[idx];
        const parents = folder.parents.concat(getPathKey(folder.realPath));

        arrForEach(getEntries(folder.realPath, !idx), (entry) => {
            const name = entry.name;
            if (name.charAt(0) !== ".") {
                const fullPath = path.join(folder.realPath, name);
                const type = getEntryType(entry, fullPath);
                if (type === "folder") {
                    const realPath = entry.isSymbolicLink() ? fs.realpathSync(fullPath) : fullPath;

                    // A link to a folder that it is in would never end
                    if (!arrIncludes(parents, getPathKey(realPath))) {
                        folders.push({ prefix: folder.prefix + name + "/", realPath, parents });
                    }
                } else if (type === "file" && name === fileName) {
                    files.push(folder.prefix + name);
                }
            }
        });
    }

    return files;
}

export function findPath(cb: (thePath: string) => string, thePath: string, cnt = 0): string {
    if (thePath && strRight(thePath, 1) != "/") {
        thePath += "/";
    }

    if (!thePath) {
        thePath = "./";
    }

    thePath = thePath.replace(/\\/g, "/").replace("/./", "/");
    let foundPath = cb(thePath);
    if (foundPath || foundPath === null) {
        return foundPath ? foundPath.replace(/\\/g, "/") : foundPath;
    }

    let current: string;
    if (!path.isAbsolute(thePath)) {
        current = path.normalize(path.join(process.cwd(), thePath));
    } else {
        current = path.normalize(thePath);
    }

    let checkPath = thePath;
    if (!path.isAbsolute(thePath)) {
        checkPath = path.normalize(path.join(process.cwd(), thePath));
    }

    if (current == path.normalize(checkPath + "../")) {
        // Looks like we are at the root of the file system, so stop
        return null;
    }

    if (cnt > 10) {
        return null;
    }

    if (thePath == "./") {
        thePath = "";
    }

    return findPath(cb, thePath + "../", cnt + 1);
}

/**
 * Normalize all path keys and `path` properties in a coverage JSON blob to use
 * forward slashes. This ensures that entries produced by tools that emit
 * Windows-style backslash paths (e.g. nyc) are treated as the same file as
 * entries produced by tools that emit POSIX-style forward-slash paths
 * (e.g. karma-typescript) when istanbul merges the coverage maps.
 *
 * Returns a new object; does not mutate the input.
 */
export function normalizeCoverageKeys(jsonBlob: Record<string, any>): Record<string, any> {
    const normalized: Record<string, any> = {};
    Object.keys(jsonBlob).forEach((key: string) => {
        const normalizedKey = key.replace(/\\/g, "/");
        const entry = jsonBlob[key];
        const normalizedEntry = entry && typeof entry === "object" ? { ...entry } : entry;

        if (normalizedEntry && normalizedEntry.path) {
            normalizedEntry.path = normalizedEntry.path.replace(/\\/g, "/");
        }

        // The later entry wins if both a backslash-keyed and a forward-slash-keyed entry
        // normalize to the same key. Cross-blob merging is handled by istanbul in the
        // main mergeCoverage loop.
        normalized[normalizedKey] = normalizedEntry;
    });
    return normalized;
}

/**
 * Returns the path of a source file for the report, which writes the page of the file to its path in the report
 * folder. A path with a ".." is resolved (from the current folder, as when the report reads the source), as its
 * page could otherwise be outside of the report folder.
 * @param file - The path of the source file, with forward slashes
 */
export function getReportPath(file: string): string {
    return /(^|\/)\.\.(\/|$)/.test(file) ? path.resolve(file).replace(/\\/g, "/") : file;
}

/**
 * Returns whether the path of a file (relative to the folder) is below the folder.
 */
export function isBelowFolder(folder: string, file: string): boolean {
    // It is an absolute path when the file is on another drive (on Windows)
    const relPath = path.relative(folder, path.resolve(folder, file));
    return !!relPath && !/^\.\.([\\/]|$)/.test(relPath) && !path.isAbsolute(relPath);
}

export function findRepoRoot(thePath: string): string {
    let foundPath = findPath((thePath) => {
        console.log("Checking [" + thePath + ".git]");
        if (fs.existsSync(thePath + ".git")) {
            // Looks like we are at the root of the repo, so stop
            return thePath.replace(/\\/g, "/").replace("/./", "/");
        }

        return;
    }, thePath);

    if (!foundPath) {
        console.error("!!! Unable to locate the repo root [" + path.join(process.cwd(), thePath) + "]");
    } else {
        while (foundPath && strEndsWith(foundPath, "/")) {
            foundPath = strLeft(foundPath, foundPath.length - 1);
        }
    }

    return foundPath;
}

