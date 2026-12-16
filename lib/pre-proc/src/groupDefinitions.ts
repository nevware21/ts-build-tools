import * as fs from "fs";
import * as path from "path";
import { arrForEach, arrSome, isArray, isObject, isString, objHasOwn, strReplace, strSplit, throwError } from "@nevware21/ts-utils";
import { IPreProcArgs } from "./interfaces/IPreArgs";
import { findRepoRoot, parseConfigText } from "./utils";
import { IPreProcDefaults, IPreProcFile } from "./interfaces/IPreProc";
import { addDefinitionGroups } from "./definitions";

export function getGroupDefinitions(preProcArgs: IPreProcArgs): string[] {
    let groupJson: IPreProcFile = {};
    let cfgPath = "";

    if (preProcArgs.preProcDef) {
        // Relative to the working directory (the current folder for the CLI)
        cfgPath = path.resolve(preProcArgs.cwd, preProcArgs.preProcDef);
        if (!fs.existsSync(cfgPath)) {
            throwError("!!! Unable to locate group definitions [" + cfgPath + "]");
        } else {
            console.log("Using: " + cfgPath);
        }

        try {
            groupJson = parseConfigText(fs.readFileSync(cfgPath, "utf-8"));
        } catch (e) {
            throwError("!!! Invalid group definitions [" + cfgPath + "] - " + (e.message || e));
        }

        if (!isObject(groupJson) || isArray(groupJson)) {
            throwError("!!! Invalid group definitions [" + cfgPath + "] - it is not an object");
        }

        // The -R folder, otherwise the root of the git repo that contains the working directory (only
        // looked for without -R, and only reported as missing when there is no repoRoot either),
        // otherwise the repoRoot of the config file; relative to the working directory (the current
        // folder for the CLI), unless it is absolute
        let repoRoot = preProcArgs.cfgRepoRoot || findRepoRoot(path.resolve(preProcArgs.cwd), !!groupJson.repoRoot) || groupJson.repoRoot || "";
        if (!isString(repoRoot)) {
            throwError("!!! Invalid group definitions [" + cfgPath + "] - the repoRoot is not a string");
        }

        preProcArgs.repoRoot = strReplace(path.resolve(preProcArgs.cwd, repoRoot), /\\/g, "/");
        console.log("Repo: " + preProcArgs.repoRoot);
        if (fs.existsSync(preProcArgs.repoRoot) && !fs.statSync(preProcArgs.repoRoot).isDirectory()) {
            throwError("!!! The repo root [" + preProcArgs.repoRoot + "] is not a folder");
        }

        let defaults = groupJson.default || {} as IPreProcDefaults;

        if (!preProcArgs.definitionGroups) {
            preProcArgs.definitionGroups = strSplit(defaults.definition || "", ",");
        }

        let missing = addDefinitionGroups(preProcArgs.globalContext.defs, groupJson, preProcArgs.definitionGroups);
        if (!preProcArgs.restoreOnly) {
            // Not reported when only restoring, as the definitions are not used then
            arrForEach(missing, (name) => {
                console.error("!!! Unable to locate the definition group [" + name + "] in [" + cfgPath + "]");
            });
        }

        if (!preProcArgs.sourceGroup) {
            preProcArgs.sourceGroup = defaults.group || "";
        }
    }

    let sourceGroup = preProcArgs.sourceGroup;
    let groups = groupJson.groups || {};
    let inConfig = cfgPath ? " in [" + cfgPath + "]" : " (no group definitions were passed)";
    if (!sourceGroup) {
        console.error(cfgPath ?
            "!!! No source group was passed, and the group definitions [" + cfgPath + "] have no default group" :
            "!!! No source group or group definitions were passed");
        return [];
    }

    if (!objHasOwn(groups, sourceGroup)) {
        console.error("!!! Unable to locate the source group [" + sourceGroup + "]" + inConfig);
        return [];
    }

    // As in earlier versions, a source group without a value (such as null) has no folders
    let folders = groups[sourceGroup] || [];
    if (!isArray(folders) || arrSome(folders, (folder) => !isString(folder))) {
        throwError("!!! The source group [" + sourceGroup + "] must be an array of folder names" + inConfig);
    }

    return folders;
}
