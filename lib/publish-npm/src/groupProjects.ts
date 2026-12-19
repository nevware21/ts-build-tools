/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { arrIndexOf, isArray, isBoolean, isObject, isStrictUndefined, objForEachKey, objKeys, strReplace, throwError } from "@nevware21/ts-utils";
import { INpmPublishArgs } from "./interfaces/INpmPublishArgs";
import { IPublishGroup } from "./interfaces/IPublishGroup";
import { isValidTag } from "./npmCommand";
import { findPublishGroupsFile, findRepoRoot, removeComments, removeJsonTrailingComma } from "./utils";

/**
 * Returns the folders of the group, and adds its settings to the arguments that were not passed on the command line
 */
function getGroupPackages(theArgs: INpmPublishArgs, group: IPublishGroup | string[]): string[] {
    if (isArray(group)) {
        return group as string[];
    }

    const invalid = "!!! Invalid publish group [" + theArgs.publishGroup + "] - ";
    const { packages, stage, tag } = (group || {}) as IPublishGroup;
    if (!isArray(packages)) {
        throwError(invalid + "packages must be an array of folders");
    }

    // A misspelled setting would otherwise publish the packages, rather than stage them
    objForEachKey(group, (name) => {
        if (name !== "packages" && name !== "stage" && name !== "tag") {
            throwError(invalid + "unknown setting [" + name + "]");
        }
    });

    if (!isStrictUndefined(stage) && !isBoolean(stage)) {
        throwError(invalid + "stage must be true or false");
    }

    if (!isStrictUndefined(tag) && !isValidTag(tag)) {
        throwError(invalid + "invalid tag [" + tag + "]");
    }

    if (stage && !theArgs.stage) {
        theArgs.stage = true;
        console.info(" - Staged publishing (from the group)");
    }

    if (tag && !theArgs.tag) {
        theArgs.tag = tag;
        console.info(" - Tag [" + tag + "] (from the group)");
    }

    return packages;
}

export function getGroupProjects(theArgs: INpmPublishArgs): string[] {
    let publishGroup = theArgs.publishGroupDef;
    if (!publishGroup) {
        publishGroup = findPublishGroupsFile("./");
        publishGroup && console.log("Using Publish Group: " + publishGroup);
    }

    if (!publishGroup || !fs.existsSync(publishGroup)) {
        throwError("!!! Unable to locate publish group definitions [" + path.resolve(publishGroup || "publish-groups.json") + "]");
    }

    // The comments are removed first, so a trailing comma that a comment follows (such as `"./lib/a", // last`) is removed too
    var groupText = removeJsonTrailingComma(removeComments(fs.readFileSync(publishGroup, "utf-8")));

    let groupJson = JSON.parse(groupText);

    // These would be ignored, so the packages would be published rather than staged
    const checkSettings = (values: any, prefix: string, isGroup?: (value: any) => boolean) => {
        objForEachKey(values, (name, value) => {
            if (/^(stage|tag)$/i.test(name) && !(isGroup && isGroup(value))) {
                throwError("!!! Invalid publish group definitions [" + publishGroup + "] - [" + prefix + name + "] must be inside a group");
            }
        });
    };

    checkSettings(groupJson, "");

    // A group can also be named stage or tag
    checkSettings(groupJson.groups, "groups.", (value) => isArray(value) || isObject(value));

    let repoRoot = groupJson.repoRoot;
    if (!repoRoot) {
        repoRoot = findRepoRoot("./");
    }

    // A repoRoot is relative to the current folder unless it is absolute (path.join would add an absolute one to the current folder)
    theArgs.repoRoot = strReplace(path.relative(process.cwd(), path.resolve(process.cwd(), (repoRoot || ""))), /\\/g, "/");
    console.log("Repo: " + theArgs.repoRoot);

    if (!theArgs.publishGroup) {
        theArgs.publishGroup = groupJson.default || "";
    }

    let groups = groupJson.groups || {};
    let groupNames = objKeys(groups);
    if (arrIndexOf(groupNames, theArgs.publishGroup) === -1) {
        throwError("!!! Unknown publish group [" + theArgs.publishGroup + "], the groups are [" + groupNames.join(", ") + "]");
    }

    return getGroupPackages(theArgs, groups[theArgs.publishGroup]);
}
