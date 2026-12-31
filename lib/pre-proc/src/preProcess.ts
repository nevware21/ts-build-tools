/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as path from "path";
import { arrForEach, strReplace } from "@nevware21/ts-utils";
import { processGroup } from "./processGroup";
import { showHelp } from "./showHelp";
import { parseArgs } from "./parseArgs";
import { getGroupDefinitions } from "./groupDefinitions";
import { findRepoRoot } from "./utils";

/**
 * Runs the `ts-preproc` command: processes the files of a source group of the config file, as
 * selected by the command line arguments. It is exported by the CLI bundle, which includes the
 * group processing (and fast-glob), for the `preProcess` of the package.
 * @param cwd - The working directory, which relative paths (such as the config file) are relative to
 * @param cmdArgs - The command line arguments
 */
export function preProcess(cwd: string, cmdArgs: string[]) {
    console.log("cwd: " + cwd);
    let theArgs = parseArgs(cwd, cmdArgs);
    if (theArgs && theArgs.help) {
        showHelp("ts-preproc");
    } else if (theArgs) {
        let groupDef = getGroupDefinitions(theArgs);

        if (!theArgs.repoRoot) {
            theArgs.repoRoot = findRepoRoot(path.resolve(cwd));
        }

        console.log(`RepoRoot: ${theArgs.repoRoot}`);


        console.log(`Process [${theArgs.sourceGroup}] packages => ${groupDef.length}`);
        console.log(` - Defined: ${JSON.stringify(theArgs.globalContext.defs, null, 4)}`);
        arrForEach(groupDef, (groupRoot) => {
            let theRoot = strReplace(path.join(theArgs.repoRoot, groupRoot), /\\/g, "/");
            console.log(` - ${theRoot}`);
            processGroup(theArgs, theRoot);
        });
    } else {
        showHelp("ts-preproc");
        process.exit(1);
    }
}
