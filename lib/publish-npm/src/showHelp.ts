/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

export function showHelp() {
    let scriptParts: string[];
    let scriptName = process.argv[1];
    if (scriptName.indexOf("\\") !== -1) {
        scriptParts = scriptName.split("\\");
        scriptName = scriptParts[scriptParts.length - 1];
    } else if (scriptName.indexOf("/") !== -1) {
        scriptParts = scriptName.split("/");
        scriptName = scriptParts[scriptParts.length - 1];
    }

    console.log("");
    console.log(scriptName + " <group> ");
    console.log("--------------------------");
    console.log(" -C|-c <file> - Specifies the custom publish group definition file, defaults to the publish-groups.json of the current folder or the nearest folder above it");
    console.log(" -stage       - Stages the packages (npm stage publish), a maintainer must then approve them (with 2FA) before they are published");
    console.log(" -tag <tag>   - Specifies the dist-tag of the packages, defaults to latest, npm 11 and later need one for a pre-release version, or one lower than the latest");
    console.log(" -test        - Runs npm with --dry-run, so nothing is published or staged");
    console.log(" <group>      - Identifies the group to publish, identifies folders");
}
