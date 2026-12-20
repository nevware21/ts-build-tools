/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { strLeft, strReplace } from "@nevware21/ts-utils";

// A line commented out by an earlier run: the indentation, "//#:" (or "// #:"), an optional label
// and, unless the line was empty (and its trailing space was removed, such as by an editor), a space
// followed by the original line. The indentation and each of these spaces may be any whitespace
// except a line ending (as the indentation that is kept when commenting out a line may be), so a
// line is never joined with the next one. The "^" also matches after a U+2028 or U+2029, so the indentation
// only starts after the last of these, as many of them would otherwise be searched again from each one (the
// text before the match is kept as it is). The lint rule reports the optional groups that have a repeat,
// but no part of the pattern backtracks with the length of the line, as each repeat is followed by a
// character that it cannot match (the "/" after the indentation, the ")" of the label and the end of
// the line).
// eslint-disable-next-line security/detect-unsafe-regex
const UNDEF = /^([^\S\r\n\u2028\u2029]*)\/\/[^\S\r\n]?#:(\([^)\r\n]+\))?(?:[^\S\r\n]([^\r\n]*))?$/gm;

// Starts the label of a line that is URL encoded. The other labels start with a "!" (also those of the
// earlier versions, which never encoded a line), so a line that they commented out is never decoded.
const ENCODED = "%";

const encodeLine = (value: string) => {
    return strReplace(value, /[@#%]/g, (ch) => encodeURIComponent(ch));
}

const decodeLine = (value: string) => {
    return strReplace(value, /%(?:40|23|25)/g, (code) => decodeURIComponent(code));
}

/**
 * Comments out a line, so that `undefSrc` restores its exact text. Other tools read annotations (which start
 * with an `@` or a `#`) in any comment and apply them to the code that follows it, so a line that has one of
 * these characters is URL encoded (`%40` and `%23`, and `%25` for a `%`), with a `%` at the start of its label.
 * @param prefix - The indentation, which is kept in front of the `//#:`
 * @param label - The label, which names the branch that excluded the line
 * @param value - The rest of the line
 */
export const commentOut = (prefix: string, label: string, value: string) => {
    if (/[@#]/.test(label + value)) {
        label = ENCODED + encodeLine(label);
        value = encodeLine(value);
    }

    return prefix + "//#:" + (label ? "(" + label + ")" : "") + " " + value;
}

/**
 * Restores the lines that were commented out by an earlier run (the lines that start with `//#:` or
 * `// #:`, after any indentation), so the source is back to its original form. A line whose label starts
 * with a `%` is also decoded (see the README).
 * @param src - The source
 * @returns The restored source
 */
export const undefSrc = (src: string) => {
    return strReplace(src, UNDEF, (all, g1, g2, g3) => {
        return g1 + (g2 && g2.charAt(1) === ENCODED ? decodeLine(g3 || "") : (g3 || ""));
    });
}

/**
 * Returns `true` when the line was commented out by an earlier run, so `undefSrc` restores it (a
 * line that starts with `//#:` or `// #:`, after any indentation, followed by an optional label and,
 * unless the line was empty, a space and the original line). It is `false` when only the text after a line
 * (or paragraph) separator in the line starts with `//#:`, as the line then has other code.
 * @param line - The line, without its line ending
 */
export const isCommentedOut = (line: string) => {
    const start = line.search(UNDEF);

    // Only the rest of the indentation (such as a U+2028) is before the match
    return start >= 0 && !/[\S\r\n]/.test(strLeft(line, start));
}
