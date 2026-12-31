/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { strEndsWith, strLeft, strReplace, strRight, strSubstring } from "@nevware21/ts-utils";

const PUBLISH_GROUPS_JSON = "publish-groups.json";

// Reads a UTF-8 file, without the byte order mark that some editors add at its start (JSON does not allow it)
export function readText(fileName: string): string {
    const text = fs.readFileSync(fileName, "utf-8");
    return text.charCodeAt(0) === 0xFEFF ? strSubstring(text, 1) : text;
}

// Removes the comma before a "}", "]" or another comma, but not one inside a JSON string (which is
// matched first, and kept). The lint rule reports the nested repeats of the string, but they don't backtrack,
// as each part ends at a character that it cannot match (a "\" or the last quote). The last quote is optional,
// as a string without it (which is not valid JSON) would otherwise be searched again from each of its quotes
export function removeJsonTrailingComma(text: string): string {
    // eslint-disable-next-line security/detect-unsafe-regex
    return strReplace(text, /("[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*"?)|,(\s*[}\],])/g, (match: string, str: string, after: string) => str || after);
}

// Removes the "//" comments and the whitespace at the end of the lines, but not a "//" inside a JSON
// string (such as in a URL), which is matched first and kept (see removeJsonTrailingComma)
export function removeComments(text: string): string {
    // eslint-disable-next-line security/detect-unsafe-regex
    return strReplace(text, /("[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*"?)|(\s*\/\/.*$)|(\s*$)/gm, (match: string, str: string) => str || "");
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

export function findPublishGroupsFile(thePath: string, name = PUBLISH_GROUPS_JSON): string {
    let foundPath = findPath((thePath) => {
        if (fs.existsSync(thePath + name)) {
            return thePath + name;
        }

        if (fs.existsSync(thePath + ".git")) {
            // Looks like we are at the root of the repo, so stop
            return null;
        }

        return;
    }, thePath);

    return foundPath;
}

export function findRepoRoot(thePath: string): string {
    let foundPath = findPath((thePath) => {
        console.log("Checking [" + thePath + ".git]");
        if (fs.existsSync(thePath + ".git")) {
            // Looks like we are at the root of the repo, so stop
            return strReplace(strReplace(thePath, /\\/g, "/"), "/./", "/");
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

