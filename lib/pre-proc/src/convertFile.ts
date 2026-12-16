/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrForEach, asString, isStrictUndefined, objDeepCopy, objForEachKey, strReplace, strStartsWith, strSubstring } from "@nevware21/ts-utils";
import { IStateContext } from "./interfaces/IStateContext";
import { ILine } from "./getLines";
import { IFileStateContext, processDirective } from "./processDirective";
import { IState } from "./interfaces/IState";
import { DefinedState, DirectiveType } from "./constants";
import { getUnknownDirective, parseDirective } from "./directive";

/**
 * Called for each problem found while processing a file that does not stop the processing, such as
 * an unknown directive or a block that is not closed by an `#endif`.
 * @param message - The problem
 * @param line - The 1-based number of the line the problem was found on
 */
export type PreProcReporter = (message: string, line: number) => void;

/**
 * The error thrown by `convertFile` for a problem that stops the processing, such as an invalid
 * `#if` expression.
 */
export interface IPreProcError extends Error {
    /**
     * The 1-based number of the line the error was found on.
     */
    line: number;
}

const DIRECTIVE_NAMES: { [key: number]: string } = {
    [DirectiveType.IfDef]: "#ifdef",
    [DirectiveType.IfNDef]: "#ifndef",
    [DirectiveType.If]: "#if",
    [DirectiveType.Elif]: "#elif",
    [DirectiveType.Else]: "#else"
};

const createLineError = (e: any, line: number): IPreProcError => {
    let err = new Error(e && e.message ? e.message : asString(e)) as IPreProcError;
    err.line = line;

    return err;
}

const calcState = (context: IFileStateContext): IState => {
    let name: string = "";
    let prefix: string = "";
    let theState: DefinedState = DefinedState.NotSet;
    let directive: DirectiveType = DirectiveType.NotSet;
    
    arrForEach(context.states, (state) => {
        // Any Not defined causes the remaining items to be bypassed
        if (state.state === DefinedState.NotDefined) {
            name = state.name;
            theState = DefinedState.NotDefined;
            prefix = state.prefix;
            directive = state.directive;
            return -1;
        }
    });

    return {
        name: name,
        state: theState,
        prefix: prefix || "",
        directive: directive
    }
}

const applyUndefined = (theState: IState, theLine: string) => {
    let prefix = theState.prefix;
    if (strStartsWith(theLine, prefix)) {
        if(theState.name) {
            return prefix + "//#:(" + theState.name + ") " + strSubstring(theLine, prefix.length);
        }

        return prefix + "//#: " + strSubstring(theLine, prefix.length);
    }

    return strReplace(theLine, /^(\s*)/, (all, g1) => {
        if (theState.name) {
            return g1 + "//#:(" + theState.name + ") ";
        }

        return g1 + "//#: ";
    });
}

/**
 * Applies the directives to the lines of a file, commenting out the excluded lines (`line.value`
 * is updated in place).
 * @param baseContext - The definitions to apply; they are not changed (a copy is used), so a `#define`
 * or `#undef` only applies to the rest of these lines
 * @param lines - The lines of the file, as returned by `getLines`
 * @param report - Called for each problem that does not stop the processing, such as an unknown
 * directive; when not set the problems are written to `console.error`
 * @returns `true` when any line was changed
 * @throws An {@link IPreProcError} for a problem that stops the processing, such as an invalid
 * `#if` expression; the `lines` before it may already have been changed, so they should be
 * discarded. An error thrown by `report` is passed on unchanged.
 */
export const convertFile = (baseContext: IStateContext, lines: ILine[], report?: PreProcReporter) => {
    let changed = false;
    let lineNum = 0;
    let reporterFailed = false;
    let reportLine = (message: string, line: number) => {
        if (report) {
            try {
                report(message, line);
            } catch (e) {
                reporterFailed = true;
                throw e;
            }
        } else {
            console.error(`${message} (line ${line})`);
        }
    };

    // A copy of the definitions, in an object of its own: objDeepCopy only copies a plain object, so the
    // definitions of an object that is not one (such as process.env or a class instance) are copied here
    let defs: { [name: string]: any } = {};
    objForEachKey(baseContext.defs, (name, value) => {
        defs[name] = objDeepCopy(value);
    });

    let fileContext: IFileStateContext = {
        defs: defs,
        states: [],
        report: (message: string) => reportLine(message, lineNum)
    }
    let theState = calcState(fileContext);

    arrForEach(lines, (theLine, idx) => {
        lineNum = idx + 1;
        let value = theLine.value;
        let theDirective = parseDirective(value);
        if (theDirective) {
            try {
                processDirective(fileContext, theDirective.prefix, theDirective.directive);
            } catch (e) {
                if (reporterFailed) {
                    // Thrown by the caller's reporter (for example when warnings are treated as errors)
                    throw e;
                }

                throw createLineError(e, lineNum);
            }

            // Remember where the current block (or branch) started, to report it when it is not closed
            let states = fileContext.states;
            if (states.length && isStrictUndefined(states[states.length - 1].line)) {
                states[states.length - 1].line = lineNum;
            }

            theState = calcState(fileContext);
        } else {
            let unknown = getUnknownDirective(value);
            if (unknown) {
                // Most likely a misspelled directive, which is otherwise silently treated as a comment
                fileContext.report(`Unknown/Unsupported directive [${unknown}]`);
            }

            if (theState.state === DefinedState.NotDefined) {
                value = applyUndefined(theState, value);
            }
        }

        if (value !== theLine.value) {
            //console.log(` => [${value}]`);
            theLine.value = value;
            changed = true;
        }
    });

    // A block that is not closed applies to the rest of the file, which is most likely a mistake
    // (or its #endif was in a comment that was removed, for example by the TypeScript compiler)
    arrForEach(fileContext.states, (state) => {
        reportLine(`${DIRECTIVE_NAMES[state.directive] || "#if"} is not closed by an #endif`, state.line || lines.length);
    });

    return changed;
}

