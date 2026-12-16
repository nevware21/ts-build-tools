/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { strIndexOf, strSplit } from "@nevware21/ts-utils";

export function showHelp(scriptName: string) {
    let scriptParts: string[];
    if (strIndexOf(scriptName, "\\") !== -1) {
        scriptParts = strSplit(scriptName, "\\");
        scriptName = scriptParts[scriptParts.length - 1];
    } else if (strIndexOf(scriptName, "/") !== -1) {
        scriptParts = strSplit(scriptName, "/");
        scriptName = scriptParts[scriptParts.length - 1];
    }

    console.log("");
    console.log(scriptName + " [<definitions> [<group>]] [-D <name>]* [-C <config file>] [-R <repoRoot>] [-restore]");
    console.log("--------------------------");
    console.log(" <definitions>    - Use the global group definitions, this is a comma separated list of groups to process");
    console.log(" <group>          - Identifies the group of projects to process");
    console.log(" -D <name>        - Define the named variable, can be specified more than once");
    console.log(" -C <config file> - The json config file to use (default: ../pre-proc.json), also -c");
    console.log(" -R <repoRoot>    - The repository root, also -r");
    console.log(" -restore         - Only restore the lines commented out by an earlier run");
    console.log(" -h               - Show this help, also --help");
}
