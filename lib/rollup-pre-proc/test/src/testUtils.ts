/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export interface IPosition {
    line: number;
    column: number;
}

export interface ISourcePosition extends IPosition {
    source: number;
}

/**
 * Creates a new, empty temporary folder.
 */
export function createTempDir(prefix: string): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Removes a temporary folder and its content.
 */
export function removeTempDir(dir: string) {
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) { /* ignore */ }
}

/**
 * Removes a symbolic link or junction (only the link, not the folder it links to). A failure is
 * ignored, so it does not hide the result of a test.
 */
export function removeLink(link: string) {
    try {
        fs.unlinkSync(link);
    } catch (e) {
        try {
            fs.rmdirSync(link);
        } catch (e2) {
            // ignore
        }
    }
}

/**
 * Returns the folder containing `.git` at or above `dir`, or `null` when there is none.
 */
export function findGitRoot(dir: string): string | null {
    let current = path.resolve(dir);
    while (!fs.existsSync(path.join(current, ".git"))) {
        const parent = path.dirname(current);
        if (parent === current) {
            return null;
        }
        current = parent;
    }

    return current;
}

/**
 * Writes a config file (text or an object written as JSON) into the folder and returns its path.
 */
export function writeConfig(dir: string, cfg: object | string, name = "preproc.json"): string {
    const cfgFile = path.join(dir, name);
    fs.writeFileSync(cfgFile, typeof cfg === "string" ? cfg : JSON.stringify(cfg, null, 2), "utf-8");
    return cfgFile;
}

/**
 * Captures any console.error output while running the callback.
 */
export function captureErrors<T>(cb: () => T): { result: T, errors: string[] } {
    const errors: string[] = [];
    const orgError = console.error;
    console.error = (...args: any[]) => {
        errors.push(args.join(" "));
    };

    try {
        return { result: cb(), errors };
    } finally {
        console.error = orgError;
    }
}

/**
 * What ends a line in the source maps of Rollup 5.0.3 and later.
 */
export const ALL_LINE_ENDS = /\r\n|[\r\n\u2028\u2029]/;

/**
 * What ends a line in the source maps of the earlier versions of rollup (and of MagicString 0.30).
 */
export const LF_LINE_END = /\n/;

/**
 * Returns what ends a line in the source maps of a version of rollup.
 */
export function getLineEnd(rollupVersion: string): RegExp {
    const version = rollupVersion.split(".").map((part) => parseInt(part, 10));
    return version[0] > 5 || (version[0] === 5 && (version[1] > 0 || version[2] >= 3)) ? ALL_LINE_ENDS : LF_LINE_END;
}

/**
 * Returns the 0-based line and column of the first occurrence of `text` in `code`.
 * @param lineEnd - What ends a line (see getLineEnd)
 */
export function findPosition(code: string, text: string, lineEnd: RegExp = /\r\n|\r|\n/): IPosition {
    const idx = code.indexOf(text);
    if (idx < 0) {
        throw new Error(`"${text}" was not found`);
    }

    const before = code.substring(0, idx).split(lineEnd);
    return { line: before.length - 1, column: before[before.length - 1].length };
}

/**
 * Decodes the `mappings` of a source map into segments per generated line, where each segment
 * is `[generatedColumn, sourceIndex, originalLine, originalColumn, ...]` (all 0-based).
 */
export function decodeMappings(mappings: string): number[][][] {
    const state = [ 0, 0, 0, 0, 0 ];
    return mappings.split(";").map((line) => {
        state[0] = 0;
        return line.split(",").filter(Boolean).map((segment) => {
            const values: number[] = [];
            let value = 0;
            let shift = 0;
            for (let lp = 0; lp < segment.length; lp++) {
                const digit = BASE64.indexOf(segment[lp]);
                value += (digit & 31) << shift;
                if (digit & 32) {
                    shift += 5;
                } else {
                    values.push(value & 1 ? -(value >>> 1) : value >>> 1);
                    value = 0;
                    shift = 0;
                }
            }

            return values.map((delta, idx) => {
                state[idx] += delta;
                return state[idx];
            });
        });
    });
}

/**
 * Returns the original position that a source map maps the generated position to, as a source
 * map consumer does: the position of the last segment that starts at or before the generated
 * column, without adding the distance from the segment start. Returns `null` when the position
 * is not mapped (no segment, or a segment without an original position).
 */
export function originalPosition(map: { mappings: string }, generated: IPosition): ISourcePosition | null {
    const segments = decodeMappings(map.mappings)[generated.line] || [];
    let found: number[] = null;
    segments.forEach((segment) => {
        if (segment[0] <= generated.column) {
            found = segment;
        }
    });

    return found && found.length >= 4 ? { source: found[1], line: found[2], column: found[3] } : null;
}

/**
 * Returns the position of the first occurrence of `text` in the `code` of the source `source`.
 * @param lineEnd - What ends a line (see findPosition)
 */
export function sourcePosition(source: number, code: string, text: string, lineEnd?: RegExp): ISourcePosition {
    const pos = findPosition(code, text, lineEnd);
    return { source, line: pos.line, column: pos.column };
}
