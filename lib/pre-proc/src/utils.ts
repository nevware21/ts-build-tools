/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { strEndsWith, strIndexOf, strLeft, strReplace, strRight, strSubstring, strTrim } from "@nevware21/ts-utils";

/**
 * Parses the text of a configuration file (JSON), which may start with a byte order mark and contain
 * `//` and `/* *\/` comments, trailing commas (also followed by a comment) and, as in earlier versions,
 * a comma followed by another comma. Comment markers and commas inside a string (such as the `//` of
 * a URL) are part of the string. The comments and the removed commas are replaced by spaces (keeping
 * their line breaks), so the line and column of an error are those of the text.
 * @param text - The text of the configuration file
 * @returns The parsed configuration (usually an `IPreProcFile`)
 * @throws A `SyntaxError` when the text is not valid, including a `/*` comment without its `*\/`
 */
export function parseConfigText(text: string): any {
    // The parts of the text to parse (each comma is a part of its own, so it can be replaced)
    let parts: string[] = [];
    let idx = text.charCodeAt(0) === 0xFEFF ? 1 : 0;
    let len = text.length;

    // The index in `parts` of the last comma when only whitespace and comments follow it, otherwise -1
    let lastComma = -1;

    while (idx < len) {
        let ch = text.charAt(idx);
        if (ch === "\"") {
            // A string, up to its closing quote (skipping the escaped characters)
            let end = idx + 1;
            while (end < len && text.charAt(end) !== "\"") {
                end += text.charAt(end) === "\\" ? 2 : 1;
            }

            parts.push(strSubstring(text, idx, end + 1));
            lastComma = -1;
            idx = end + 1;
        } else if (ch === "/" && (text.charAt(idx + 1) === "/" || text.charAt(idx + 1) === "*")) {
            // A comment, up to the end of the line or to its "*/"
            let end: number;
            if (text.charAt(idx + 1) === "/") {
                end = idx;
                while (end < len && text.charAt(end) !== "\n" && text.charAt(end) !== "\r") {
                    end++;
                }
            } else {
                end = strIndexOf(text, "*/", idx + 2);
                if (end < 0) {
                    throw new SyntaxError("Unterminated comment in JSON at position " + idx);
                }

                end += 2;
            }

            parts.push(strReplace(strSubstring(text, idx, end), /[^\r\n]/g, " "));
            idx = end;
        } else {
            if ((ch === "}" || ch === "]" || ch === ",") && lastComma >= 0) {
                // Remove a trailing comma before the closing bracket (or before another comma)
                parts[lastComma] = " ";
            }

            if (ch === ",") {
                lastComma = parts.length;
            } else if (strTrim(ch)) {
                lastComma = -1;
            }

            parts.push(ch);
            idx++;
        }
    }

    return JSON.parse(parts.join(""));
}

export function findPath(cb: (thePath: string) => string, thePath: string, cnt = 0): string {
    if (thePath && strRight(thePath, 1) != "/") {
        thePath += "/";
    }

    if (!thePath) {
        thePath = "./";
    }

    thePath = strReplace(strReplace(thePath, /\\/g, "/"), "/./", "/");
    let foundPath = cb(thePath);
    if (foundPath || foundPath === null) {
        return foundPath ? strReplace(foundPath, /\\/g, "/") : foundPath;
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
 * Returns the closest folder with a `.git` (the root of the git repo), starting at the path
 * (relative to the current folder, unless it is absolute) and looking at most 11 folders up, as the
 * CLI does to locate the repo root.
 * @param thePath - The folder to start at
 * @param quiet - Do not report (with `console.error`) that there is none
 * @returns The folder with `/` separators, relative to the current folder when `thePath` is relative
 * (such as `../..`), or `null` when there is none. It is not normalized (such as `src/../..` for `src`,
 * or `<thePath>/..`), so use `path.resolve` to compare it with another path
 */
export function findRepoRoot(thePath: string, quiet?: boolean): string | null {
    let foundPath = findPath((thePath) => {
        if (fs.existsSync(thePath + ".git")) {
            // Looks like we are at the root of the repo, so stop
            return strReplace(strReplace(thePath, /\\/g, "/"), "/./", "/");
        }

        return;
    }, thePath);

    if (!foundPath) {
        if (!quiet) {
            console.error("!!! Unable to locate the repo root [" + path.resolve(process.cwd(), thePath) + "]");
        }
    } else {
        while (foundPath && strEndsWith(foundPath, "/")) {
            foundPath = strLeft(foundPath, foundPath.length - 1);
        }
    }

    return foundPath;
}

