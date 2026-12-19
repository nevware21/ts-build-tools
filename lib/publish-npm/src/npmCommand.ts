/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as path from "path";
import { isString, strReplace, strSplit } from "@nevware21/ts-utils";
import { INpmPublishArgs } from "./interfaces/INpmPublishArgs";

/**
 * The first npm version with the `npm stage` command
 */
export const MIN_STAGE_NPM_VERSION = "11.15.0";

/**
 * Returns true when the npm version (as written by `npm --version`) has the `npm stage` command
 */
export function isStageSupported(npmVersion: string): boolean {
    const parts = /^\s*(\d+)\.(\d+)\./.exec(npmVersion || "");
    if (!parts) {
        return false;
    }

    const minParts = strSplit(MIN_STAGE_NPM_VERSION, ".");
    const major = +parts[1] - +minParts[0];

    return major > 0 || (major === 0 && +parts[2] >= +minParts[1]);
}

/**
 * Returns true when the value is a tag that can be passed to npm, which is limited to the characters of a usual tag,
 * as it is added to the npm command
 */
export function isValidTag(tag: any): boolean {
    return isString(tag) && /^\w[\w.-]*$/.test(tag);
}

/**
 * Returns the npm command that publishes (or stages) the package file
 * @param theArgs - The command line arguments
 * @param packageFile - The path of the package (.tgz) file, relative to the current folder or absolute
 */
export function getNpmCommand(theArgs: INpmPublishArgs, packageFile: string): string {
    let packageSpec = strReplace(packageFile, /\\/g, "/");
    if (!path.isAbsolute(packageFile) && !/^\.\.?\//.test(packageSpec)) {
        // npm requires the "./" for a relative path, as "folder/name" can also be a GitHub repo
        packageSpec = "./" + packageSpec;
    }

    let npmCmd = `npm ${theArgs.stage ? "stage publish" : "publish"} "${packageSpec}" --access public`;
    if (theArgs.stage) {
        // npm only writes the stage id in its normal output, so don't use the silent (npm run -s) or json settings of the user
        npmCmd += " --loglevel notice --no-json";
    }

    if (theArgs.tag) {
        npmCmd += " --tag " + theArgs.tag;
    }

    if (theArgs.dryRun) {
        npmCmd += " " + theArgs.dryRun;
    }

    return npmCmd;
}

/**
 * Returns the id which `npm stage publish` wrote for the staged package, such as
 * `+ name@1.0.0 (staged with id 1234)`, or null when it has none (such as for a dry run)
 */
export function getStageId(npmOutput: string): string | null {
    const match = /\(staged with id ([^\s()]+)\)/.exec(npmOutput || "");

    return match ? match[1] : null;
}
