/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { strReplace } from "@nevware21/ts-utils";

// A line commented out by an earlier run: the indentation, "//#:" (or "// #:"), an optional label
// and, unless the line was empty (and its trailing space was removed, such as by an editor), a space
// followed by the original line. The indentation and each of these spaces may be any whitespace
// except a line ending (as the indentation that is kept when commenting out a line may be), so a
// line is never joined with the next one.
const UNDEF = /^([^\S\r\n]*)\/\/[^\S\r\n]?#:(\([^)\r\n]+\))?(?:[^\S\r\n]([^\r\n]*))?$/gm;

/**
 * Restores the lines that were commented out by an earlier run (the lines that start with `//#:` or
 * `// #:`, after any indentation), so the source is back to its original form.
 * @param src - The source
 * @returns The restored source
 */
export const undefSrc = (src: string) => {
    return strReplace(src, UNDEF, (all, g1, g2, g3) => {
        return g1 + (g3 || "");
    });
}

/**
 * Returns `true` when the line was commented out by an earlier run, so `undefSrc` restores it (a
 * line that starts with `//#:` or `// #:`, after any indentation, followed by an optional label and,
 * unless the line was empty, a space and the original line).
 * @param line - The line, without its line ending
 */
export const isCommentedOut = (line: string) => {
    return undefSrc(line) !== line;
}
