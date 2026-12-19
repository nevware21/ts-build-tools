/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2024 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as vm from "vm";
import { asString, getGlobal, isString, objHasOwn, strIndexOf, strSubstring, strTrim, throwError } from "@nevware21/ts-utils";
import { IStateContext } from "./interfaces/IStateContext";

/**
 * Returns `true` when the name is a global (such as `Math` or `undefined`) that an expression may use.
 * Names that the global object only inherits from `Object.prototype` (such as `constructor` or
 * `toString`) are not treated as globals.
 */
function isGlobalName(theGlobal: any, name: string) {
    return name in theGlobal && (objHasOwn(theGlobal, name) || !(name in Object.prototype));
}

/**
 * Returns the definition when it is defined (an own property), otherwise `undefined`.
 */
function getDefined(target: any, prop: string | symbol) {
    if (objHasOwn(target, prop)) {
        return target[prop];
    }

    return undefined;
}

/**
 * Returns the message of the syntax error of a statement that is not a valid expression. It is the
 * error of the statement compiled on its own (as a script), so it does not refer to the parentheses
 * that `compileIf` adds around it (such as "Unexpected token ')'" for `DEBUG &&`, which is "Unexpected
 * end of input"), unless the statement is a valid script (such as `DEBUG; TEST`).
 */
function getSyntaxError(statement: string, e: any): string {
    try {
        // Only compiled, never run
        new vm.Script(statement + "\n");
    } catch (scriptError) {
        return scriptError.message || asString(scriptError);
    }

    return (e && e.message) || asString(e);
}

/**
 * Compiles the statement. It is placed on its own line so it may end with a // comment, and an
 * error while evaluating it (such as reading a property of an undefined name) evaluates as false.
 * @throws A `SyntaxError` when the statement is not a valid JavaScript expression
 */
function compileIf(statement: string): Function {
    let theFunc = new Function("__scope", "with(__scope) { try { return (\n" + statement + "\n); } catch(e) { return false; } }");

    // An expression also compiles as the content of an array, while a statement that closes the
    // parentheses around it (such as "A) || (B") does not
    new Function("return [\n" + statement + "\n];");

    return theFunc;
}

/**
 * Returns the text with each ";" outside the comments replaced by a space, when it is only
 * whitespace, ";" characters and comments (block comments, which may be followed by a // comment),
 * otherwise `null`.
 */
function getOnlyComments(text: string): string | null {
    let result = "";
    let pos = 0;
    for (;;) {
        while (pos < text.length && (text.charAt(pos) === ";" || !strTrim(text.charAt(pos)))) {
            result += text.charAt(pos) === ";" ? " " : text.charAt(pos);
            pos++;
        }

        if (pos >= text.length || strSubstring(text, pos, pos + 2) === "//") {
            return result + strSubstring(text, pos);
        }

        if (strSubstring(text, pos, pos + 2) !== "/*") {
            return null;
        }

        let end = strIndexOf(text, "*/", pos + 2);
        if (end < 0) {
            return null;
        }

        result += strSubstring(text, pos, end + 2);
        pos = end + 2;
    }
}

/**
 * Returns the value without the whitespace and ";" characters at its end, or `null` when there is
 * no ";" at its end.
 */
function trimEndSemicolons(value: string): string | null {
    let end = value.length;
    let found = false;
    while (end > 0) {
        let ch = value.charAt(end - 1);
        if (ch === ";") {
            found = true;
        } else if (strTrim(ch)) {
            break;
        }

        end--;
    }

    return found ? strSubstring(value, 0, end) : null;
}

// The most "//" or "/*" (with a ";" before them) to try when removing the ";" before a comment, half
// of them from the first and half from the last, so a long line with many of them is not slow to report
const MAX_COMMENT_TRIES = 32;

/**
 * Compiles the statement without the ";" at its end, which may be before a comment (a // comment,
 * or block comments that are only followed by whitespace, ";" or a // comment, as the ";" between
 * and after them are removed too). It first tries the end of the statement, then each "//" or "/*"
 * that has a ";" before it, alternately from the first and from the last: one may also be inside a
 * string (so the comment starts at a later one) or inside the comment (so it starts at an earlier
 * one). At most one of them compiles, as removing a ";" before one that does not start the comment
 * leaves the statement invalid. Only `MAX_COMMENT_TRIES` (32) of them are tried, the first 16 and
 * the last 16, so a statement with more of them, whose comment starts at one in between, is
 * reported as invalid.
 * @returns The compiled statement, or `null` when none of them compiles
 */
function compileWithoutSemicolon(statement: string): Function | null {
    let theFunc: Function = null;
    let tryCompile = (value: string) => {
        try {
            theFunc = compileIf(value);
        } catch (e) {
            // Try the next one
        }

        return !!theFunc;
    };

    let trimmed = trimEndSemicolons(statement);
    if (trimmed !== null && tryCompile(trimmed)) {
        return theFunc;
    }

    // The positions of the "//" and "/*" that have a ";" before them
    let positions: number[] = [];
    let idx = strIndexOf(statement, "/");
    while (idx >= 0) {
        let next = statement.charAt(idx + 1);
        if ((next === "/" || next === "*") && trimEndSemicolons(strSubstring(statement, 0, idx)) !== null) {
            positions.push(idx);
        }

        idx = strIndexOf(statement, "/", idx + 1);
    }

    for (let lp = 0; lp < positions.length && lp < MAX_COMMENT_TRIES; lp++) {
        let pos = positions[lp % 2 ? positions.length - 1 - (lp >> 1) : lp >> 1];
        let rest = getOnlyComments(strSubstring(statement, pos));
        if (rest !== null && tryCompile(trimEndSemicolons(strSubstring(statement, 0, pos)) + " " + rest)) {
            return theFunc;
        }
    }

    return null;
}

/**
 * Evaluates an if statement
 * @param context - The current state context
 * @param statement - The statement to evaluate
 * @param directive - The directive name used when reporting an invalid statement
 * @param checkOnly - Only check that the statement is valid, without evaluating it (returns `false`)
 * @returns The result of the evaluation
 * @throws An `Error` when the statement is not a valid JavaScript expression, or when (as it is evaluated)
 * it assigns to or deletes a name, such as `DEBUG = 1` (the change is not made)
 */
export function evaluateIf(context: IStateContext, statement: string, directive: string = "#if", checkOnly?: boolean) {
    let theGlobal: any = getGlobal();

    // The first name that the expression tries to change, such as DEBUG for `DEBUG = 1` (most likely
    // a typo for `DEBUG == 1`), `delete DEBUG` or `this.DEBUG = 1`: the change is not made (it would
    // otherwise define DEBUG for the rest of the file, or change a global such as Math)
    let changed: string = null;
    let preventChange = function(target: any, prop: string | symbol) {
        if (changed === null) {
            changed = asString(prop);
        }

        return false;
    };

    // The scope used to resolve the names of the expression. All the names are resolved through it
    // (also the globals), so an assignment to any name is prevented
    let scope = new Proxy(context.defs, {
        has: function(target: any, prop: string | symbol) {
            return isString(prop) || objHasOwn(target, prop);
        },
        get: function(target: any, prop: string | symbol) {
            if (objHasOwn(target, prop)) {
                return target[prop];
            }

            // Names that are not defined resolve to undefined (rather than throwing a ReferenceError),
            // unless they are globals such as Math or undefined
            return isString(prop) && isGlobalName(theGlobal, prop) ? theGlobal[prop] : undefined;
        },
        set: preventChange,
        deleteProperty: preventChange,
        defineProperty: preventChange
    });

    // `this` in the expression: only the definitions, so `"NAME" in this` checks whether NAME is defined
    let defined = new Proxy(context.defs, {
        has: function(target: any, prop: string | symbol) {
            return objHasOwn(target, prop);
        },
        get: getDefined,
        set: preventChange,
        deleteProperty: preventChange,
        defineProperty: preventChange,
        setPrototypeOf: function(target: any) {
            return preventChange(target, "__proto__");
        },
        preventExtensions: function(target: any) {
            // Such as Object.preventExtensions(this), Object.seal(this) or Object.freeze(this)
            return preventChange(target, "this");
        }
    });

    if (getOnlyComments(statement) !== null) {
        // Only whitespace, ";" characters and comments, such as a bare #if (which would otherwise be
        // reported as a syntax error of the code that wraps it)
        throwError(`Invalid ${directive} expression [${statement}] - the expression is missing`);
    }

    let theFunc: Function;
    try {
        theFunc = compileIf(statement);
    } catch (e) {
        // As in earlier versions, the expression may end with ";" (also before, between or after
        // the comments at its end); the error is reported for the original statement
        theFunc = compileWithoutSemicolon(statement);
        if (!theFunc) {
            throwError(`Invalid ${directive} expression [${statement}] - ${getSyntaxError(statement, e)}`);
        }
    }

    if (checkOnly) {
        return false;
    }

    let result = theFunc.call(defined, scope);
    if (changed !== null) {
        throwError(`Invalid ${directive} expression [${statement}] - it may not assign to or delete [${changed}] (use == or === to compare)`);
    }

    return result;
}
