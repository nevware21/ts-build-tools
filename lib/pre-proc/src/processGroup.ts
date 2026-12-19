/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { globbySync, isDynamicPattern } from "globby";
import { arrForEach, strReplace, strSubstring, throwError } from "@nevware21/ts-utils";
import { processFile } from "./processFile";
import { IPreProcArgs } from "./interfaces/IPreArgs";

function isDirectory(thePath: string): boolean {
    try {
        return fs.statSync(thePath).isDirectory();
    } catch (e) {
        return false;
    }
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
        // A folder that exists is passed as the cwd (rather than as part of the pattern), so the
        // characters of its path that have a meaning in a glob pattern (such as the "(" and ")" of
        // "Program Files (x86)") are not matched as a pattern
        files = globbySync("**/*.ts", { cwd: sourceRoot, absolute: true });
    } else if (fs.existsSync(sourceRoot)) {
        throwError("!!! The group folder [" + sourceRoot + "] is not a folder");
    } else {
        // Otherwise, as in earlier versions, the group folder may be a glob pattern (such as
        // "./lib/*" or "../tools/*"). It is matched from the repo root (passed as the cwd), so the
        // characters of the path of the repo root are not matched as a pattern either
        let repoRoot = path.resolve(theArgs.repoRoot);
        let pattern = strReplace(path.relative(repoRoot, sourceRoot), /\\/g, "/");

        // A group folder with a drive letter (such as "C:/lib" or "C:lib") is appended to the repo
        // root, so it is not found, as in earlier versions: path.relative returns it with the drive
        // letter, which would match the folder on that drive. The pattern is only empty for the repo
        // root itself, when it does not exist ("/**/*.ts" would match the whole drive)
        let isPattern = !!pattern && !path.parse(pattern).root;

        // A leading "!" is part of the folder name, as in earlier versions (where the pattern started
        // with the repo root), so it is escaped: it would otherwise make a negative pattern, which
        // matches all the other files (and "./!" also matches the files and folders starting with ".")
        let hasBang = pattern.charAt(0) === "!";
        files = isPattern ? globbySync((hasBang ? "\\" : "") + pattern + "/**/*.ts", { cwd: repoRoot, absolute: true }) : [];
        if (!files.length) {
            console.error("!!! Unable to locate the group folder [" + sourceRoot + "]" +
                (isPattern && isDynamicPattern(hasBang ? strSubstring(pattern, 1) : pattern) ?
                    " (as a glob pattern, it matches no folders with .ts files)" : ""));
        }
    }

    arrForEach(files, (inputFile) => {
        console.debug("   - " + inputFile);
        processFile(theArgs.globalContext, theArgs.restoreOnly, inputFile);
    });
}
