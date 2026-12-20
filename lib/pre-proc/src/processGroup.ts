/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { globSync, isDynamicPattern } from "fast-glob";
import { arrFilter, arrForEach, arrMap, arrUnique, strEndsWith, strReplace, throwError } from "@nevware21/ts-utils";
import { processFile } from "./processFile";
import { IPreProcArgs } from "./interfaces/IPreArgs";

// The start of the glob pattern of a group folder: the folder to search itself, as the glob library resolves
// the ".." without reading a folder "x". The pattern of the user must not be at the start, as in earlier
// versions (where it followed the path of the repo root): a "/" there is the root of the drive, and a "!" makes
// a negative pattern, which matches all the other files. Escaping those is not enough, as the library expands
// the braces first ("{,lib}" also searches for "/**/*.ts"), and nor is the name of the repo root usable, as
// the library removes the quotes of a name such as "bob's repo" when it expands the braces.
const PATTERN_START = "x/../";

function isDirectory(thePath: string): boolean {
    try {
        return fs.statSync(thePath).isDirectory();
    } catch (e) {
        return false;
    }
}

/**
 * Returns the absolute path (with forward slashes) of each `.ts` file that matches the glob pattern, except
 * the files and folders whose name starts with a ".".
 * @param pattern - The glob pattern, which is relative to the folder
 * @param folder - The folder to search
 */
function findFiles(pattern: string, folder: string): string[] {
    // The pattern may match other files, such as the "README.md" of "READ*|lib/**/*.ts"
    let files = arrFilter(globSync(pattern, { cwd: folder }), (file) => strEndsWith(file, ".ts"));

    // Once each, as the parts of the braces may match a file with different paths, such as "{./lib,lib}"
    return arrUnique(arrMap(files, (file) => {
        // Not with the absolute option of fast-glob, which also replaces a "\" that is part of a name (it
        // can be, except on Windows)
        let fullPath = path.resolve(folder, file);
        return path.sep === "\\" ? strReplace(fullPath, /\\/g, "/") : fullPath;
    }));
}

/**
 * Processes the `.ts` files of a group folder and its sub-folders (except the files and folders
 * whose name starts with a ".").
 * @param theArgs - The arguments of the CLI
 * @param sourceRoot - The group folder, appended to the repo root (`theArgs.repoRoot`)
 */
export function processGroup(theArgs: IPreProcArgs, sourceRoot: string) {
    let files: string[];
    if (isDirectory(sourceRoot)) {
        // A folder that exists is passed as the folder to search (rather than as part of the pattern), so the
        // characters of its path that have a meaning in a glob pattern (such as the "(" and ")" of
        // "Program Files (x86)") are not matched as a pattern
        files = findFiles("**/*.ts", sourceRoot);
    } else if (fs.existsSync(sourceRoot)) {
        throwError("!!! The group folder [" + sourceRoot + "] is not a folder");
    } else {
        // Otherwise, as in earlier versions, the group folder may be a glob pattern (such as
        // "./lib/*" or "../tools/*"). It is matched from the repo root (the folder to search), so the
        // characters of the path of the repo root are not matched as a pattern either
        let repoRoot = path.resolve(theArgs.repoRoot);
        let pattern = strReplace(path.relative(repoRoot, sourceRoot), /\\/g, "/");

        // A group folder with a drive letter (such as "C:/lib" or "C:lib") is appended to the repo
        // root, so it is not found, as in earlier versions: path.relative returns it with the drive
        // letter. The pattern is only empty for the repo root itself, when it does not exist
        let isPattern = !!pattern && !path.parse(pattern).root;
        files = isPattern ? findFiles(PATTERN_START + pattern + "/**/*.ts", repoRoot) : [];
        if (!files.length) {
            // With a "./", as a "!" at the start of the group folder is part of its name (except that of a
            // "!(...)" pattern), so it does not make it a pattern
            console.error("!!! Unable to locate the group folder [" + sourceRoot + "]" +
                (isPattern && isDynamicPattern("./" + pattern) ? " (as a glob pattern, it matches no folders with .ts files)" : ""));
        }
    }

    arrForEach(files, (inputFile) => {
        console.debug("   - " + inputFile);
        processFile(theArgs.globalContext, theArgs.restoreOnly, inputFile);
    });
}
