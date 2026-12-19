import { arrIndexOf, strSplit, strStartsWith } from "@nevware21/ts-utils";
import { IPreProcArgs } from "./interfaces/IPreArgs";

const DEFAULT_PREPROC_DEF = "../pre-proc.json";

/**
 * The switches that are followed by a value
 */
const VALUE_SWITCHES = ["-D", "-C", "-c", "-R", "-r"];

/**
 * The switches that write the help
 */
const HELP_SWITCHES = ["-h", "--help"];

function isSwitch(theArg: string): boolean {
    return theArg === "-restore" || arrIndexOf(VALUE_SWITCHES, theArg) !== -1 || arrIndexOf(HELP_SWITCHES, theArg) !== -1;
}

export function parseArgs(cwd: string, cmdArgs: string[]): IPreProcArgs {
    let preProcArgs: IPreProcArgs = {
        cwd: cwd,
        preProcDef: DEFAULT_PREPROC_DEF,
        repoRoot: "",
        sourceGroup: null,
        definitionGroups: null,
        cfgRepoRoot: null,
        restoreOnly: false,
        globalContext: {
            defs: {}
        }
    };
    
    if (!cmdArgs) {
        console.error("!!! Invalid arguments -- " + cmdArgs);
        return null;
    }

    let idx = 0;
    while (idx < cmdArgs.length) {
        let theArg = cmdArgs[idx];
        if (strStartsWith(theArg, "-")) {
            if (theArg === "-restore") {
                preProcArgs.restoreOnly = true;
                console.info(" - Restoring File(s)");
            } else if (arrIndexOf(HELP_SWITCHES, theArg) !== -1) {
                preProcArgs.help = true;
                return preProcArgs;
            } else if (arrIndexOf(VALUE_SWITCHES, theArg) !== -1) {
                // The value may start with a "-" (such as a file name), unless it is another switch
                idx++;
                if (idx >= cmdArgs.length || isSwitch(cmdArgs[idx])) {
                    console.error("!!! Missing the value of switch [" + theArg + "]");
                    return null;
                }

                let value = cmdArgs[idx];
                if (theArg === "-D") {
                    preProcArgs.globalContext.defs[value] = true;
                    console.log(` - Defining ${value}`);
                } else if (theArg === "-C" || theArg === "-c") {
                    preProcArgs.preProcDef = value;
                    console.log(` - Config ${preProcArgs.preProcDef}`);
                } else {
                    preProcArgs.cfgRepoRoot = value;
                    console.log(` - Repo Root ${preProcArgs.cfgRepoRoot}`);
                }
            } else {
                console.error("!!! Unknown switch [" + theArg + "] detected");
                return null;
            }
        } else if (!preProcArgs.definitionGroups) {
            preProcArgs.definitionGroups = strSplit(theArg, ",");
            console.log(" - Using " + preProcArgs.definitionGroups.join(","));
        } else if (!preProcArgs.sourceGroup) {
            preProcArgs.sourceGroup = theArg;
            console.log(" - Using " + preProcArgs.sourceGroup);
        } else {
            console.error("!!! Invalid Argument [" + theArg + "] detected");
            return null;
        }

        idx++;
    }

    return preProcArgs;
}

