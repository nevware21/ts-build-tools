/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { isStrictUndefined, objHasOwn, strIndexOf, strReplace, strStartsWith, strSubstring, strTrim } from "@nevware21/ts-utils";
import { DefinedState, DirectiveType } from "./constants";
import { IState } from "./interfaces/IState";
import { IStateContext } from "./interfaces/IStateContext";
import { evaluateIf } from "./evaluateIf";

/**
 * The state of the file being processed by `convertFile`.
 */
export interface IFileStateContext extends IStateContext {
    /**
     * The blocks (and their current branch) that the current line is inside, from the outermost.
     */
    states: IState[];

    /**
     * Reports a problem with the line being processed that does not stop the processing, such as
     * an unknown directive; when not set the problem is written to `console.error`.
     */
    report?: (message: string) => void;
}

/**
 * Matches the `#if:<comment>`, `#ifdef:<comment>` and `#ifndef:<comment>` lines of the
 * `//#<Directive>:<Comment>` form of the 0.1.5 README, which was never implemented: they are reported
 * as unknown directives and ignored, as in 0.1.5, so (unlike another misspelled `#if`, `#ifdef` or
 * `#ifndef`) they do not start a block.
 */
const COMMENT_FORM_REGEX = /^(?:if|ifdef|ifndef):/;

const escapeName = (name: string) => {
    return strReplace(strReplace(name || "", /\(/g, "["), /\)/g, "]");
}

/**
 * Reports a problem that does not stop the processing.
 */
const reportProblem = (context: IFileStateContext, message: string) => {
    if (context.report) {
        context.report(message);
    } else {
        console.error(message);
    }
}

/**
 * Returns the name without any enclosing parentheses, so `(NAME)` and `( (NAME) )` are `NAME`, while
 * `(A)(B)` is not changed: while the name starts with a `(` whose matching `)` is its last character,
 * they are removed, with the whitespace inside them.
 */
const removeParentheses = (name: string) => {
    // The index of the ")" that closes each "(" (if any), found in one pass, so that removing many
    // nested parentheses takes a time in proportion to the length of the name
    let closing: number[] = [];
    let open: number[] = [];
    for (let lp = 0; lp < name.length; lp++) {
        let ch = name.charAt(lp);
        if (ch === "(") {
            open.push(lp);
        } else if (ch === ")" && open.length) {
            closing[open.pop()] = lp;
        }
    }

    let start = 0;
    let end = name.length - 1;
    while (start < end && name.charAt(start) === "(" && closing[start] === end) {
        start++;
        end--;
        while (start <= end && /\s/.test(name.charAt(start))) {
            start++;
        }

        while (end >= start && /\s/.test(name.charAt(end))) {
            end--;
        }
    }

    return start > 0 ? strSubstring(name, start, end + 1) : name;
}

/**
 * Returns the name used by `#ifdef`, `#ifndef` and `#undef`, removing a trailing `//` comment and
 * any enclosing parentheses, so `#ifdef(NAME)`, `#ifdef (NAME)` and `#ifdef NAME // comment` check
 * `NAME`. A name that is empty or contains spaces, other parentheses (such as `(A)(B)`) or a `:` is
 * reported, and still used (so the `#ifdef DEBUG:why` form of the 0.1.5 README checks the name
 * `DEBUG:why`, as in 0.1.5).
 */
const getDefineName = (context: IFileStateContext, directive: string, value: string) => {
    let name = removeParentheses(strTrim(strReplace(value, /\/\/.*$/, "")));

    if (!name || /[\s():]/.test(name)) {
        reportProblem(context, `Invalid name [${strTrim(value)}] for #${directive}`);
    }

    return name;
}

/**
 * Returns `true` when one of the branches of the state's `#if` / `#elif` / `#else` chain has already
 * been included.
 */
const isTaken = (state: IState) => {
    return !isStrictUndefined(state.taken) ? state.taken : state.state === DefinedState.Defined;
}

/**
 * Returns `true` when the current position is included, that is no enclosing block is excluded.
 */
const isActive = (context: IFileStateContext) => {
    let states = context.states;
    for (let lp = 0; lp < states.length; lp++) {
        if (states[lp].state === DefinedState.NotDefined) {
            return false;
        }
    }

    return true;
}

const pushState = (context: IFileStateContext, included: boolean, name: string, prefix: string, directive: DirectiveType, taken: boolean, unknown?: boolean) => {
    let state: IState = {
        name: escapeName(name),
        state: included ? DefinedState.Defined : DefinedState.NotDefined,
        prefix,
        directive,
        taken
    };

    if (unknown) {
        state.unknown = true;
    }

    context.states.push(state);
}

/**
 * Returns `true` when the directive is the keyword alone, or the keyword followed by whitespace (such
 * as a space or a tab), `(` or a `//` comment (such as `#ifdef// TODO`). For the keyword of an
 * expression (when `expression` is set, for `#if` and `#elif`) any character that cannot be part of a
 * name (that is not a letter, a digit, `_`, `$` or any other character that is not ASCII) ends the
 * keyword, as the expression may start with it (such as `#if!DEBUG`), except a `:`, which no expression
 * starts with (it is the `#if:<comment>` form of the 0.1.5 README, an unknown directive).
 */
const isKeyword = (defined: string, keyword: string, expression?: boolean) => {
    if (strStartsWith(defined, keyword)) {
        let next = defined.charAt(keyword.length);

        return !next || next === "(" || !strTrim(next) || strSubstring(defined, keyword.length, keyword.length + 2) === "//" ||
            (!!expression && next !== ":" && !/[\w$\u0080-\uffff]/.test(next));
    }

    return false;
}

/**
 * Returns the `#else` or `#endif` directive without the `//` comment that may follow it (such as
 * `#endif // DEBUG`), so it is the keyword alone; other directives are returned unchanged.
 */
const removeEndComment = (defined: string) => {
    return strReplace(defined, /^(else|endif)\s*\/\/.*$/, "$1");
}

export const processDirective = (context: IFileStateContext, prefix: string, defined: string): IState => {
    let currentState = context.states.length ? context.states[context.states.length - 1] : null;

    //console.log(` - [${defined}] - ${currentState && currentState.state} - ${currentState && currentState.name}`);
    defined = removeEndComment(defined);
    // A bare #elif (or #if), or one followed by a character such as ";" or "!" (but not ":", see isKeyword), is
    // an (invalid) expression, rather than an unknown directive that would leave the following lines in the
    // previous branch (or, for an #if, start a block that is included or excluded with the enclosing block)
    let isElif = isKeyword(defined, "elif", true);
    if ((defined === "endif" || defined === "else" || isElif) && !currentState) {
        // Most likely the start of the block is missing, or a comment containing it was removed (for
        // example by the TypeScript compiler)
        reportProblem(context, `#${isElif ? "elif" : defined} without a matching #if, #ifdef or #ifndef`);
        if (isElif) {
            // Its expression is still checked, as for an #elif that is not evaluated
            evaluateIf(context, strTrim(strSubstring(defined, 4)), "#elif", true);
        }
    } else if (defined === "endif") {
        context.states.pop();
    } else if (defined === "else") {
        if (currentState.directive === DirectiveType.Else) {
            reportProblem(context, "#else after an #else");
        }

        context.states.pop();

        // Included only when no earlier branch of this chain was included, or (for the chain of a misspelled
        // #if, #ifdef or #ifndef) as the enclosing block is
        let included = currentState.unknown || !isTaken(currentState);
        pushState(context, included, "!" + currentState.name, prefix, DirectiveType.Else, true, currentState.unknown);
    } else if(isKeyword(defined, "ifdef")) {
        let name = getDefineName(context, "ifdef", strSubstring(defined, 5));
        let included = objHasOwn(context.defs, name);
        pushState(context, included, included ? name : "!" + name, prefix, DirectiveType.IfDef, included);
    } else if(isKeyword(defined, "ifndef")) {
        let name = getDefineName(context, "ifndef", strSubstring(defined, 6));
        let included = !objHasOwn(context.defs, name);
        pushState(context, included, included ? name : "!" + name, prefix, DirectiveType.IfNDef, included);
    } else if(isKeyword(defined, "if", true)) {
        let name = strTrim(strSubstring(defined, 2));
        let included = !!evaluateIf(context, name, "#if");
        pushState(context, included, included ? name : "!{" + name + "}", prefix, DirectiveType.If, included);
    } else if (isElif) {
        if (currentState.directive === DirectiveType.Else) {
            reportProblem(context, "#elif after an #else");
        }

        context.states.pop();

        // Only evaluated when no earlier branch of this chain was included (but always checked), and not for
        // the chain of a misspelled #if, #ifdef or #ifndef, which is included as the enclosing block is
        let name = strTrim(strSubstring(defined, 4));
        let taken = isTaken(currentState);
        let included = !!evaluateIf(context, name, "#elif", taken || currentState.unknown) || !!currentState.unknown;
        pushState(context, included, included ? name : "!{" + name + "}", prefix, DirectiveType.Elif, taken || included, currentState.unknown);
    } else if (isKeyword(defined, "define")) {
        // The name (which ends at whitespace, such as a space or a tab, or at a // comment, and may be in
        // parentheses, as for #ifdef), then (after the whitespace) the value, up to a // comment that
        // follows whitespace (so the // of a value such as http://host is part of the value)
        let rest = strTrim(strReplace(strSubstring(defined, 6), /(^|\s)\/\/.*$/, ""));
        let end = rest.search(/\s|\/\//);
        let name = removeParentheses(end < 0 ? rest : strSubstring(rest, 0, end));
        if (!name || /[()]/.test(name)) {
            // Such as a bare `#define`, `#define // comment` or `#define NAME(arg)` (also checked inside an
            // excluded block)
            reportProblem(context, `Invalid name [${strTrim(strSubstring(defined, 6))}] for #define`);
        } else {
            if (strIndexOf(name, ":") !== -1) {
                // Such as the `#define DEBUG:why` form of the 0.1.5 README, which is reported, and still defines
                // the name `DEBUG:why`, as in 0.1.5 (as for #ifdef)
                reportProblem(context, `Invalid name [${strTrim(strSubstring(defined, 6))}] for #define`);
            }

            if (isActive(context)) {
                let value: any = end < 0 || strSubstring(rest, end, end + 2) === "//" ? true : strTrim(strSubstring(rest, end));

                context.defs[name] = value;
                //console.log(` - Defining ${name} = ${value}`);
            }
        }
    } else if (isKeyword(defined, "undef")) {
        // The name is checked (and reported) also inside an excluded block, as for #ifdef
        let name = getDefineName(context, "undef", strSubstring(defined, 5));
        if (isActive(context)) {
            delete context.defs[name];
            //console.log(` - Undefining ${name}`);
        }
    } else {
        reportProblem(context, `Unknown/Unsupported directive [${defined}]`);
        if (strStartsWith(defined, "if") && !COMMENT_FORM_REGEX.test(defined)) {
            // A misspelled #if, #ifdef or #ifndef (such as `#ifdef!DEBUG`, `#ifdefDEBUG` or `#if$X`, but not the
            // `#if:<comment>`, `#ifdef:<comment>` or `#ifndef:<comment>` form of the 0.1.5 README, which is
            // ignored) still starts a block, so its #endif does not end the enclosing block (which would include
            // the rest of that block's lines). As its condition is not known, the lines of the block and of its
            // #elif and #else branches are included or excluded as those of the enclosing block are
            let directive = strStartsWith(defined, "ifndef") ? DirectiveType.IfNDef : (strStartsWith(defined, "ifdef") ? DirectiveType.IfDef : DirectiveType.If);
            pushState(context, true, "{" + defined + "}", prefix, directive, false, true);
        } else if (currentState && currentState.unknown && strStartsWith(defined, "endif")) {
            // An #endif followed by other text (such as the `#endifDEBUG` of an `#ifdefDEBUG`, `#endif DEBUG` or
            // `#endif:<comment>`) ends the block of a misspelled #if, #ifdef or #ifndef, as both lines were ignored
            // in 0.1.5, but not another block (see the README)
            context.states.pop();
        }
    }

    return context.states.length ? context.states[context.states.length - 1] : { name: "", state: DefinedState.NotSet, prefix, directive: DirectiveType.NotSet };
}
