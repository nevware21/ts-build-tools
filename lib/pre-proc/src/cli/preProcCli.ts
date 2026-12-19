import * as path from "path";
import { arrForEach, arrSlice, strReplace } from "@nevware21/ts-utils";
import { processGroup } from "../processGroup";
import { showHelp } from "../showHelp";
import { parseArgs } from "../parseArgs";
import { getGroupDefinitions } from "../groupDefinitions";
import { IPreProcArgs } from "../interfaces/IPreArgs";

// The preProcess of the package loads this bundle (which includes the group processing) to call it
export { preProcess } from "../preProcess";

function runCli() {
    try {
        console.log("cwd: " + process.cwd());

        let theArgs: IPreProcArgs = null;
        if (process.argv.length < 2) {
            console.error("!!! Invalid number of arguments -- " + process.argv.length);
        } else {
            theArgs = parseArgs(process.cwd(), arrSlice(process.argv, 2));
        }
    
        if (theArgs && theArgs.help) {
            showHelp(process.argv[1]);
        } else if (theArgs) {
            let groupDef = getGroupDefinitions(theArgs);
    
            console.log(`Process [${theArgs.sourceGroup}] packages => ${groupDef.length}`);
            console.log(` - Defined: ${JSON.stringify(theArgs.globalContext.defs, null, 4)}`);
            arrForEach(groupDef, (groupRoot) => {
                let theRoot = strReplace(path.join(theArgs.repoRoot, groupRoot), /\\/g, "/");
                console.log(` - ${theRoot}`);
                processGroup(theArgs, theRoot);
            });
        } else {
            showHelp(process.argv[1]);
            process.exit(1);
        }
    } catch (err) {
        console.error(err.message || err);
        process.exit(2);
    }
}

// Only run the command when this is run as the ts-preproc command (rather than loaded)
if (require.main === module) {
    runCli();
}
