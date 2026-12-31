/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { arrIndexOf, strIndexOf, strSubstring, strTrim } from "@nevware21/ts-utils";

/**
 * Matches a directive line: optional indentation, `//`, at most one space, `#`, then one of the
 * supported directive keywords, or `ifdef`, `ifndef` or `endif` directly followed by an ASCII letter,
 * a digit or `_` (a misspelled `#ifdef` or `#ifndef`, such as `//#ifdefDEBUG`, which starts a block,
 * and the `//#endifDEBUG` that may end it, see processDirective). Other `//#` comments (such as
 * `// #region` or `//# sourceMappingURL=`) and the `//#:` comment-out markers are not directives.
 */
const DIRECTIVE_REGEX = /^(\s*)\/\/\s?#\s*((?:(?:ifdef|ifndef|if|elif|else|endif|define|undef)\b|(?:ifn?def|endif)\w).*)$/;

/**
 * Matches any comment that looks like a directive: `//`, at most one space, `#`, then a word.
 */
const DIRECTIVE_LIKE_REGEX = /^\s*\/\/\s?#\s*([A-Za-z_$][\w$]*)/;

/**
 * Comments that look like directives but are used by other tools, so they are not reported, such as
 * `# debugId=` (written by rollup and other bundlers) and `# allFunctionsCalledOnLoad` (a V8 compile hint).
 */
const KNOWN_COMMENTS = ["region", "endregion", "sourceMappingURL", "sourceURL", "debugId", "allFunctionsCalledOnLoad"];

/**
 * The annotations of the code for bundlers and minifiers, such as `__PURE__` and `__NO_SIDE_EFFECTS__`
 * after a `#`, which are not reported either. They are written here without the `#`, which rollup would
 * read as an annotation of the code after this comment.
 */
const ANNOTATION_REGEX = /^__[A-Z_]+__$/;

/**
 * The parts of a directive line.
 */
export interface IDirective {
    /**
     * The whitespace before the directive's `//`.
     */
    prefix: string;

    /**
     * The directive keyword and its arguments, trimmed (for example `ifdef DEBUG`).
     */
    directive: string;
}

/**
 * Parses a single line as a ts-preproc directive.
 * @param line - The line to parse, without its line ending.
 * @returns The directive parts, or `null` when the line is not a directive.
 */
export function parseDirective(line: string): IDirective | null {
    let matches = DIRECTIVE_REGEX.exec(line);
    if (matches) {
        return {
            prefix: matches[1],
            directive: strTrim(matches[2])
        };
    }

    return null;
}

/**
 * Returns `true` when the line is a ts-preproc directive line, that is a `//` comment that starts
 * with `#if`, `#ifdef`, `#ifndef`, `#elif`, `#else`, `#endif`, `#define` or `#undef` (at the end
 * of the line, or followed by any character other than an ASCII letter, a digit or `_`), or with
 * `#ifdef`, `#ifndef` or `#endif` followed by an ASCII letter, a digit or `_` (such as a misspelled
 * `//#ifdefDEBUG` and its `//#endifDEBUG`). This includes a line that `convertFile` reports as an
 * unknown directive because of the text after the keyword (such as `//#endif DEBUG`, `//#if$X` or
 * `//#ifdefDEBUG`).
 * @param line - The line to check, without its line ending.
 */
export function isDirective(line: string): boolean {
    return DIRECTIVE_REGEX.test(line);
}

/**
 * Returns the text of a comment that looks like a directive (`//#word` or `// #word`) but is not
 * a supported directive, such as a misspelled `//#endfi`, so it can be reported. Returns `null`
 * for directives, for other lines, and for the comments used by other tools (`#region`,
 * `#endregion`, `# sourceMappingURL=`, `# sourceURL=`, `# debugId=`, `# allFunctionsCalledOnLoad` and
 * annotations such as `__PURE__` after a `#`).
 * @param line - The line to check, without its line ending.
 */
export function getUnknownDirective(line: string): string | null {
    if (!DIRECTIVE_REGEX.test(line)) {
        let matches = DIRECTIVE_LIKE_REGEX.exec(line);
        if (matches && arrIndexOf(KNOWN_COMMENTS, matches[1]) === -1 && !ANNOTATION_REGEX.test(matches[1])) {
            return strTrim(strSubstring(line, strIndexOf(line, "#") + 1));
        }
    }

    return null;
}
