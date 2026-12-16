/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrConcat, arrSlice, strStartsWith } from "@nevware21/ts-utils";
import { INpmPublishArgs } from "./interfaces/INpmPublishArgs";
import { isValidTag } from "./npmCommand";

/**
 * Returns true when `npm run` kept the switch for itself, as it does for a switch that isn't after a `--`. It then doesn't
 * pass it to the script, and only sets it in the environment as `true` (another value is a setting, such as `--stage=prod`).
 */
function isKeptByNpm(name: string): boolean {
    return process.env["npm_config_" + name] === "true";
}

export function parseArgs(): INpmPublishArgs {
    let theArgs: INpmPublishArgs = {
        publishGroupDef: null,
        repoRoot: "",
        publishGroup: null,
        dryRun: ""
    };

    if (process.argv.length < 2) {
        console.error("!!! Invalid number of arguments -- " + process.argv.length);
        return null;
    }

    let idx = 2;
    while (idx < process.argv.length) {
        let theArg = process.argv[idx];
        if (strStartsWith(theArg, "-")) {
            if (theArg === "-test") {
                theArgs.dryRun = "--dry-run";
                console.info(" - Test Mode");
            } else if (theArg === "-stage") {
                theArgs.stage = true;
                console.info(" - Staged publishing");
            } else if (theArg === "-tag") {
                let theTag = process.argv[idx + 1];
                if (!isValidTag(theTag)) {
                    console.error("!!! Missing or invalid tag [" + theTag + "] for -tag");
                    return null;
                }

                theArgs.tag = theTag;
                console.info(" - Tag [" + theTag + "]");
                idx++;
            } else if (theArg === "-C" || theArg === "-c") {
                let theFile = process.argv[idx + 1];
                if (!theFile || strStartsWith(theFile, "-")) {
                    console.error("!!! Missing file [" + theFile + "] for " + theArg);
                    return null;
                }

                theArgs.publishGroupDef = theFile;
                console.info(" - Custom Publish Group Definition [" + theArgs.publishGroupDef + "]");
                idx++;
            } else {
                console.error("!!! Unknown switch [" + theArg + "] detected");
                return null;
            }
        } else if (!theArgs.publishGroup) {
            theArgs.publishGroup = theArg;
        } else {
            console.error("!!! Invalid Argument [" + theArg + "] detected");
            return null;
        }

        idx++;
    }

    // Don't publish the packages when they should be staged, or when nothing should be published
    let lostSwitches: string[] = [];
    !theArgs.stage && isKeptByNpm("stage") && lostSwitches.push("-stage");
    !theArgs.dryRun && isKeptByNpm("test") && lostSwitches.push("-test");
    if (lostSwitches.length) {
        // The same command with every switch after the "--" ("npx" is the event of npm exec)
        let event = process.env.npm_lifecycle_event;
        let theCmd = (event && event !== "npx" ? "npm run " + event + " -- " : "npm exec -- publish-npm ") +
            arrConcat(lostSwitches, arrSlice(process.argv, 2)).join(" ");
        console.error("!!! npm didn't pass the " + lostSwitches.join(" ") + " on, add a -- before the switches, eg. " + theCmd +
            " (use '--' when PowerShell removes it)");
        return null;
    }

    return theArgs;
}