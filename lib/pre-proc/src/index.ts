/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { loadCli } from "./loadCli";

// The in-memory processing API (used by rollup-pre-proc and similar tools)
export { getLines, LineEnding } from "./getLines";
export type { ILine } from "./getLines";
export { convertFile } from "./convertFile";
export type { PreProcReporter, IPreProcError } from "./convertFile";
export { isDirective } from "./directive";
export { undefSrc, isCommentedOut } from "./undef";
export type { IStateContext } from "./interfaces/IStateContext";

// The configuration file helpers, which the CLI uses
export { parseConfigText, findRepoRoot } from "./utils";
export { addDefinitionGroups } from "./definitions";
export type { IPreProcFile, IPreProcDefaults, IGroups, IDefinitions, IGroupDefines } from "./interfaces/IPreProc";

/**
 * Runs the `ts-preproc` command: processes the files of a source group of the config file, as
 * selected by the command line arguments.
 *
 * The group processing (which includes fast-glob) is only part of the CLI bundle
 * (`dist/bin/ts-preproc.js`), which is loaded when this is called, so the rest of the API does not
 * load it. As the ES module builds (`module`) cannot load it (and do not refer to it, so bundlers
 * do not include it), only the CommonJS builds (`main`) support this.
 *
 * As the command does, it ends the process with exit code 1 (`process.exit(1)`) when the arguments
 * are not valid (such as an unknown switch, a switch without its value, or `null`), after writing
 * the help; any other problem (such as a configuration file that is not found, or an invalid `#if`
 * expression) throws an `Error`.
 * @param cwd - The working directory, which relative paths (such as the config file) are relative to
 * @param cmdArgs - The command line arguments
 */
export function preProcess(cwd: string, cmdArgs: string[]): void {
    loadCli()(cwd, cmdArgs);
}
