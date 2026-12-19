/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import { arrForEach, strIndexOf, throwError } from "@nevware21/ts-utils";
import { undefSrc } from "./undef";
import { LineEnding, getLines } from "./getLines";
import { convertFile } from "./convertFile";
import { IStateContext } from "./interfaces/IStateContext";

/**
 * Reads a file as UTF-8, or (when it is not valid UTF-8, such as a Windows-1252 file) as Latin-1, so that
 * every byte of it is kept when it is written with the same encoding. The directives only use ASCII
 * characters, which are the same in both.
 */
function readSource(inputFile: string): { src: string, encoding: "utf8" | "latin1" } {
    let content = fs.readFileSync(inputFile);
    let src = content.toString("utf8");

    // A byte that is not valid is read as U+FFFD (which a valid file may also contain)
    if (strIndexOf(src, "\uFFFD") !== -1 && !Buffer.from(src, "utf8").equals(content)) {
        return { src: content.toString("latin1"), encoding: "latin1" };
    }

    return { src, encoding: "utf8" };
}

/**
 * Processes a single file: restores the lines commented out by an earlier run and (unless
 * `restoreOnly`) applies the directives, writing the file only when it changed. The problems are
 * written to `console.error` as `<file>:<line>: <message>`. A file that is not valid UTF-8 keeps its
 * other bytes.
 * @param globalContext - The definitions to apply
 * @param restoreOnly - Only restore the lines commented out by an earlier run
 * @param inputFile - The file to process
 * @throws An `Error` (with the file and line in its message) for a problem that stops the
 * processing, such as an invalid `#if` expression; the file is not updated
 */
export function processFile(globalContext: IStateContext, restoreOnly: boolean, inputFile: string) {
    let { src: orgSrc, encoding } = readSource(inputFile);

    let newSrc = undefSrc(orgSrc);
    if (!restoreOnly) {
        let lines = getLines(newSrc);
        let changed: boolean;
        try {
            changed = convertFile(globalContext, lines, (message, line) => {
                console.error(`${inputFile}:${line}: ${message}`);
            });
        } catch (e) {
            // Stop without updating the file
            throwError(`${inputFile}:${(e && e.line) || 0}: ${(e && e.message) || e}`);
        }

        if (changed) {
            newSrc = "";
            arrForEach(lines, (theLine) => {
                newSrc = newSrc + theLine.value;
                switch (theLine.ending) {
                case LineEnding.Unix:
                    newSrc += "\n";
                    break;
                case LineEnding.Mac:
                    newSrc += "\r";
                    break;
                case LineEnding.Win:
                    newSrc += "\r\n";
                    break;
                }
            });
        }
    }

    if (newSrc != orgSrc) {
        // File Changed
        console.debug("     - Updating: " + inputFile);

        fs.writeFileSync(inputFile, newSrc, { encoding });
    }
}
