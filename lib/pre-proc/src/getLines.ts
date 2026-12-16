/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { strSubstring } from "@nevware21/ts-utils";

/**
 * The line ending of a line returned by `getLines`.
 */
export enum LineEnding {
    /**
     * No line ending (the last line of the text)
     */
    None = 0,

    /**
     * LF
     */
    Unix = 1,

    /**
     * CR
     */
    Mac = 2,

    /**
     * CR LF
     */
    Win = 3
}

/**
 * A line of a text, as returned by `getLines`.
 */
export interface ILine {
    /**
     * The original text of the line, without its line ending.
     */
    orgValue: string;

    /**
     * The text of the line, without its line ending; `convertFile` updates it.
     */
    value: string;

    /**
     * The index of the start of the line in the text.
     */
    idx: number;

    /**
     * The length of the original text of the line, without its line ending.
     */
    len: number;

    /**
     * The line ending that follows the line.
     */
    ending: LineEnding
}

/**
 * Splits a text into lines, keeping the line ending of each line (LF, CR or CR LF), so the text can
 * be rebuilt from the lines.
 * @param theValue - The text
 * @returns The lines; an empty text has no lines
 */
export const getLines = (theValue: string) => {
    var value = "" + theValue;
    var lines: ILine[] = [];
    var idx = 0;
    var startIdx = 0;
    var eol = 0;

    while ((idx + eol) < value.length) {
        startIdx = idx + eol;
        idx += eol;
        eol = 0;

        while (idx < value.length && !(value[idx] === "\n" || value[idx] === "\r")) {
            idx++;
        }

        let ending: LineEnding = LineEnding.None;
        if (value.length > idx) {
            if (value[idx] === "\n") {
                eol = 1;
                ending = LineEnding.Unix;
            } else if(value[idx] === "\r") {
                eol = 1;
                ending = LineEnding.Mac;
                if (value.length > idx && value[idx + 1] === "\n") {
                    eol++;
                    ending = LineEnding.Win;
                }
            }
        }

        let theLine: string;
        let len = idx - startIdx;
        if (len > 0) {
            theLine = strSubstring(value, startIdx, idx);
        }

        if (theLine || ending !== LineEnding.None) {
            lines.push({
                orgValue: theLine || "",
                value: theLine || "",
                idx: startIdx,
                len: len,
                ending: ending
            });
        }
    }

    return lines;
};
