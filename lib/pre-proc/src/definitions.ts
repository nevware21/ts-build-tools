/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrForEach, arrIndexOf, isArray, objForEachKey, objHasOwn, strSplit, strTrim } from "@nevware21/ts-utils";
import { IGroupDefines, IPreProcFile } from "./interfaces/IPreProc";

/**
 * Adds the definitions of definition groups of a configuration file to `defs`, as the CLI does: a
 * group only sets a name that is not already set to a truthy value, so when several groups define
 * the same name the first truthy value is used (or the last value, when none of them is truthy), and
 * a name that is already set to a truthy value (such as one passed with `-D`) is kept.
 * @param defs - The definitions to add to
 * @param config - The configuration file, as returned by `parseConfigText`
 * @param groupNames - The names of the definition groups, as an array or a comma-separated list;
 * each name is trimmed, and empty names are ignored
 * @returns The names that are not definition groups of the configuration file (each once), so
 * they can be reported
 */
export function addDefinitionGroups(defs: IGroupDefines, config: IPreProcFile, groupNames: string | string[]): string[] {
    let missing: string[] = [];
    let definitions = (config && config.definitions) || {};

    arrForEach(isArray(groupNames) ? groupNames : strSplit(groupNames || "", ","), (theName) => {
        let name = strTrim(theName || "");
        if (name) {
            if (!objHasOwn(definitions, name)) {
                if (arrIndexOf(missing, name) === -1) {
                    missing.push(name);
                }
            } else {
                objForEachKey(definitions[name] || {}, (key, value) => {
                    if (!objHasOwn(defs, key) || !defs[key]) {
                        defs[key] = value;
                    }
                });
            }
        }
    });

    return missing;
}
