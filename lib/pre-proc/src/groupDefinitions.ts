import * as fs from "fs";
import * as path from "path";
import { arrForEach, isArray, objHasOwn, strSplit } from "@nevware21/ts-utils";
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
            throw new Error("!!! Unable to locate group definitions [" + cfgPath + "]");
        } else {
            console.log("Using: " + cfgPath);
        }

        try {
            groupJson = parseConfigText(fs.readFileSync(cfgPath, "utf-8"));
        } catch (e) {
            throw new Error("!!! Invalid group definitions [" + cfgPath + "] - " + (e.message || e));
        }

        if (!groupJson || typeof groupJson !== "object" || isArray(groupJson)) {
            throw new Error("!!! Invalid group definitions [" + cfgPath + "] - it is not an object");
        }

        // The -R folder, otherwise the root of the git repo that contains the working directory (only
        // looked for without -R, and only reported as missing when there is no repoRoot either),
        // otherwise the repoRoot of the config file; relative to the working directory (the current
        // folder for the CLI), unless it is absolute
        let repoRoot = preProcArgs.cfgRepoRoot || findRepoRoot(path.resolve(preProcArgs.cwd), !!groupJson.repoRoot) || groupJson.repoRoot || "";
        if (typeof repoRoot !== "string") {
            throw new Error("!!! Invalid group definitions [" + cfgPath + "] - the repoRoot is not a string");
        }

        preProcArgs.repoRoot = path.resolve(preProcArgs.cwd, repoRoot).replace(/\\/g, "/");
        console.log("Repo: " + preProcArgs.repoRoot);
        if (fs.existsSync(preProcArgs.repoRoot) && !fs.statSync(preProcArgs.repoRoot).isDirectory()) {
            throw new Error("!!! The repo root [" + preProcArgs.repoRoot + "] is not a folder");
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
    if (!isArray(folders) || folders.some((folder) => typeof folder !== "string")) {
        throw new Error("!!! The source group [" + sourceGroup + "] must be an array of folder names" + inConfig);
    }

    return folders;
}
