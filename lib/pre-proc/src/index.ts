import * as path from "path";
import { processGroup } from "./processGroup";
import { showHelp } from "./showHelp";
import { parseArgs } from "./parseArgs";
import { getGroupDefinitions } from "./groupDefinitions";
import { findRepoRoot } from "./utils";

// Low-level in-memory processing API (used by rollup-pre-proc and similar tools)
export { getLines } from "./getLines";
export type { ILine } from "./getLines";
export { LineEnding } from "./getLines";
export { convertFile } from "./convertFile";
export { undefSrc } from "./undef";
export type { IStateContext } from "./interfaces/IStateContext";
export type { IState } from "./interfaces/IState";
export { DefinedState, DirectiveType } from "./constants";
export type { IPreProcFile, IPreProcDefaults, IGroups, IDefinitions, IGroupDefines } from "./interfaces/IPreProc";

export function preProcess(cwd: string, cmdArgs: string[]) {
    console.log("cwd: " + cwd);
    let theArgs = parseArgs(cwd, cmdArgs);
    if (theArgs) {
        let groupDef = getGroupDefinitions(theArgs);

        if (!theArgs.repoRoot) {
            theArgs.repoRoot = findRepoRoot("");
        }
        
        console.log(`RepoRoot: ${theArgs.repoRoot}`);


        console.log(`Process [${theArgs.sourceGroup}] packages => ${groupDef.length}`);
        console.log(` - Defined: ${JSON.stringify(theArgs.globalContext.defs, null, 4)}`);
        groupDef.forEach((groupRoot) => {
            let theRoot = path.join(theArgs.repoRoot, groupRoot).replace(/\\/g, "/")
            console.log(` - ${theRoot}`);
            processGroup(theArgs, theRoot);
        });
    } else {
        showHelp("ts-preProccess");
        process.exit(1);
    }
}