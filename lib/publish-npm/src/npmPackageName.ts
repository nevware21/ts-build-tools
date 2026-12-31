/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { strReplace } from "@nevware21/ts-utils";
import { readText, removeJsonTrailingComma } from "./utils";

export function getNpmPackageName(packageJsonFile: string) {
    var packageText = removeJsonTrailingComma(readText(packageJsonFile));

    let packageJson = JSON.parse(packageText);
    let packageName = packageJson.name;
    let packageVersion = packageJson.version;

    let theNpmPackageName = packageName + "-" + packageVersion;

    theNpmPackageName = strReplace(strReplace(theNpmPackageName, "@", ""), "/", "-");

    return theNpmPackageName + ".tgz";
}

