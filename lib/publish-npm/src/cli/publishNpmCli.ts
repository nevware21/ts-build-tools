/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import * as child_process from "child_process";
import { arrForEach, arrMap, strTrim, throwError } from "@nevware21/ts-utils";
import { getGroupProjects } from "../groupProjects";
import { parseArgs } from "../parseArgs";
import { showHelp } from "../showHelp";
import { getNpmCommand, getStageId, isStageSupported, MIN_STAGE_NPM_VERSION } from "../npmCommand";
import { getNpmPackageName } from "../npmPackageName";
import { INpmPublishArgs } from "../interfaces/INpmPublishArgs";

interface IPackageFile {
    name: string;
    file: string;
}

function getPackageFile(theArgs: INpmPublishArgs, packageRoot: string): IPackageFile {
    let packageJsonFile = path.join(theArgs.repoRoot, packageRoot + "/package.json");

    if (!fs.existsSync(packageJsonFile)) {
        throwError("!!! Source package.json doesn't exist [" + packageJsonFile + "] - [" + theArgs.repoRoot + ", " + packageRoot + "]");
    }

    let packageName = getNpmPackageName(packageJsonFile);
    let npmPackageName = path.join(theArgs.repoRoot, packageRoot + "/" + packageName);
    if (!fs.existsSync(npmPackageName)) {
        throwError("!!! NPM Package not found [" + npmPackageName + "] - [" + theArgs.repoRoot + ", " + packageRoot + "]");
    }

    return { name: packageName, file: npmPackageName };
}

function checkStageSupport() {
    let npmVersion = strTrim(child_process.execSync("npm --version", { encoding: "utf8", stdio: [ "ignore", "pipe", "inherit" ] }));
    if (!isStageSupported(npmVersion)) {
        throwError("!!! npm " + npmVersion + " doesn't support staged publishing, it needs npm " + MIN_STAGE_NPM_VERSION +
            " or later with Node.js 22.14.0 or later (this is Node.js " + process.version + ")." +
            " Update Node.js first if it is older, then run: npm install -g npm@11");
    }
}

/**
 * Runs the npm command and returns the stage id of the package (if it was staged)
 */
function runNpm(theArgs: INpmPublishArgs, npmCmd: string): string | null {
    if (theArgs.stage) {
        // Staging doesn't prompt, so the output can be read to get the stage id
        let npmOutput = child_process.execSync(npmCmd, { encoding: "utf8", stdio: [ "inherit", "pipe", "inherit" ] });
        console.log(npmOutput);

        return getStageId(npmOutput);
    }

    // npm only prompts for the 2FA (and waits for it) when it uses the terminal
    child_process.execSync(npmCmd, { stdio: "inherit" });

    return null;
}

function showStaged(staged: { name: string, id: string }[]) {
    console.log("\n\n##################################################################");
    console.log(`Staged ${staged.length} package(s), they are not published until a maintainer approves them (with 2FA)`);
    console.log(" - on npmjs.com, in the Staged Packages tab, or");
    console.log(" - with npm, in this order:");
    arrForEach(staged, (thePackage) => {
        console.log(`     npm stage approve ${thePackage.id}   (${thePackage.name})`);
    });
    console.log("##################################################################");
}

(function() {
    try {
        console.log("cwd: " + process.cwd());
        let theArgs = parseArgs();
        
        if (theArgs) {
            // This also adds the settings of the group (stage and tag) to the arguments
            let packages = getGroupProjects(theArgs);
            let action = theArgs.stage ? "Staging" : "Publishing";
            let staged: { name: string, id: string }[] = [];
    
            console.log(`${action} [${theArgs.publishGroup}] packages => ${packages.length}`);

            // Check every package first, so a missing one doesn't leave only some of them published
            let packageFiles = arrMap(packages, (packageRoot) => getPackageFile(theArgs, packageRoot));
            if (theArgs.stage) {
                checkStageSupport();
            }

            try {
                arrForEach(packageFiles, (packageFile) => {
                    console.log("\n\n##################################################################");
                    console.log(`${action} - ${packageFile.name}`);
                    console.log("##################################################################");
                    console.log(`npm package present ${packageFile.file}`);

                    let npmCmd = getNpmCommand(theArgs, packageFile.file);
                    console.log(`Running: "${npmCmd}"`);

                    let stageId = runNpm(theArgs, npmCmd);
                    if (stageId) {
                        staged.push({ name: packageFile.name, id: stageId });
                    }
                });
            } finally {
                // Also when a later package failed, as the ids are needed to approve or reject the staged ones
                if (staged.length > 0) {
                    showStaged(staged);
                }
            }
        } else {
            showHelp();
            process.exit(1);
        }
    } catch (err) {
        console.error(err.message || err);
        process.exit(2);
    }
})();
