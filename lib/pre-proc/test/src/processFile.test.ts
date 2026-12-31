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
import { expect } from "@nevware21/tripwire";
import { processFile } from "../../src/processFile";

describe("processFile", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    let dir: string;
    let errors: string[];
    let updated: string[];
    let orgError: any;
    let orgDebug: any;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-file-"));
        errors = [];
        updated = [];
        orgError = console.error;
        orgDebug = console.debug;
        console.error = (...args: any[]) => {
            errors.push(args.join(" "));
        };
        console.debug = (...args: any[]) => {
            updated.push(args.join(" "));
        };
    });

    afterEach(() => {
        console.error = orgError;
        console.debug = orgDebug;
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            // ignore
        }
    });

    function writeFile(name: string, content: string): string {
        const file = path.join(dir, name);
        fs.writeFileSync(file, content, "utf8");
        return file;
    }

    function readFile(file: string): string {
        return fs.readFileSync(file, "utf8");
    }

    it("comments out the excluded lines and reports the problems with the file and line", () => {
        const file = writeFile("a.ts", "a();\n//#endfi\n//#ifdef DEBUG\ndebug();\n//#endif\n");
        processFile({ defs: {} }, false, file);

        expect(readFile(file)).equals("a();\n//#endfi\n//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n");
        expect(errors).to.deep.equal([ `${file}:2: Unknown/Unsupported directive [endfi]` ]);
        expect(updated.length).equals(1);
    });

    it("throws an error with the file and line for an invalid #if expression, without updating the file", () => {
        // Previously processed with other definitions, so the restore alone would change it
        const content = "//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n//#if A &&\na();\n//#endif\n";
        const file = writeFile("bad.ts", content);

        let message = "";
        try {
            processFile({ defs: { DEBUG: true } }, false, file);
        } catch (e) {
            message = e.message;
        }

        expect(message.indexOf(`${file}:4: Invalid #if expression [A &&]`)).equals(0);
        expect(readFile(file)).equals(content);
        expect(updated).to.deep.equal([]);
    });

    it("keeps the CRLF, CR and missing last line endings", () => {
        const content = "//#ifdef A\r\na();\r\n//#endif\r\n//#ifdef B\rb();\r//#endif\rlast();";
        const file = writeFile("endings.ts", content);
        processFile({ defs: {} }, false, file);

        expect(readFile(file)).equals("//#ifdef A\r\n//#:(!A) a();\r\n//#endif\r\n//#ifdef B\r//#:(!B) b();\r//#endif\rlast();");
        expect(errors).to.deep.equal([]);

        // And restores them
        processFile({ defs: {} }, true, file);
        expect(readFile(file)).equals(content);
    });

    it("keeps the bytes of a file that is not valid UTF-8", () => {
        // "é", a non-breaking space and a curly quote in Windows-1252, a UTF-8 character and an incomplete one
        const content = Buffer.concat([
            Buffer.from("//#ifdef DEBUG\nlog(\"caf"), Buffer.from([ 0xE9, 0xA0, 0x92 ]), Buffer.from("\", \"\u20AC\");\n"),
            Buffer.from("//#endif\n// "), Buffer.from([ 0xE2, 0x82 ]), Buffer.from("\n")
        ]);
        const file = path.join(dir, "latin1.ts");
        fs.writeFileSync(file, content);
        processFile({ defs: {} }, false, file);

        const prefix = "//#ifdef DEBUG\n";
        expect(fs.readFileSync(file).toString("hex")).equals(Buffer.concat([
            Buffer.from(prefix + "//#:(!DEBUG) "), content.slice(prefix.length)
        ]).toString("hex"));

        processFile({ defs: {} }, true, file);
        expect(fs.readFileSync(file).toString("hex")).equals(content.toString("hex"));
        expect(updated.length).equals(2);
    });

    it("finds a directive on the first line of a file that has a UTF-8 byte order mark but is not valid UTF-8", () => {
        // A UTF-8 byte order mark, then an "é" in Windows-1252
        const bom = Buffer.from([ 0xEF, 0xBB, 0xBF ]);
        const content = Buffer.concat([
            bom, Buffer.from("//#ifdef DEBUG\nlog(\"caf"), Buffer.from([ 0xE9 ]), Buffer.from("\");\n//#endif\n")
        ]);
        const file = path.join(dir, "latin1-bom.ts");
        fs.writeFileSync(file, content);
        processFile({ defs: {} }, false, file);

        const prefix = "//#ifdef DEBUG\n";
        expect(fs.readFileSync(file).toString("hex")).equals(Buffer.concat([
            bom, Buffer.from(prefix + "//#:(!DEBUG) "), content.slice(bom.length + prefix.length)
        ]).toString("hex"));
        expect(errors).to.deep.equal([]);

        processFile({ defs: {} }, true, file);
        expect(fs.readFileSync(file).toString("hex")).equals(content.toString("hex"));
        expect(updated.length).equals(2);
    });

    it("processes a file that contains the replacement character or a byte order mark as UTF-8", () => {
        const content = "\uFEFF//#ifdef \u00C9TAT\nlog(\"\uFFFD \u00E9 \u{1F600}\");\n//#endif\n";
        const file = writeFile("utf8.ts", content);
        processFile({ defs: { "\u00C9TAT": true } }, false, file);
        expect(readFile(file)).equals(content);

        processFile({ defs: {} }, false, file);
        expect(readFile(file)).equals(content.replace("log(", "//#:(!\u00C9TAT) log("));
        processFile({ defs: {} }, true, file);
        expect(readFile(file)).equals(content);
    });

    it("throws an error with the file for a value thrown while reporting a problem", () => {
        const file = writeFile("report.ts", "a();\n//#endfi\n");
        [ "stop", undefined ].forEach((value) => {
            console.error = () => {
                throw value;
            };

            let message = "";
            try {
                processFile({ defs: {} }, false, file);
            } catch (e) {
                message = e.message;
            }

            expect(message).equals(`${file}:0: ${value}`);
        });

        expect(readFile(file)).equals("a();\n//#endfi\n");
    });

    it("does not write a file that does not change", () => {
        const file = writeFile("same.ts", "//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n");
        processFile({ defs: {} }, false, file);

        expect(readFile(file)).equals("//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n");
        expect(updated).to.deep.equal([]);
        expect(errors).to.deep.equal([]);
    });

    it("only restores the commented out lines when restoreOnly is set", () => {
        const file = writeFile("restore.ts", "//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n//#endfi\n//#if A &&\n");
        processFile({ defs: {} }, true, file);

        expect(readFile(file)).equals("//#ifdef DEBUG\ndebug();\n//#endif\n//#endfi\n//#if A &&\n");
        expect(errors).to.deep.equal([]);
    });

    it("encodes the lines that have an @ or a #, and restores the exact file", () => {
        const content = "//#ifdef DEBUG\r\n/** @internal */\r\nthis.#a = \"50% %40 \u00e9\";\r\ndebug(\"%23\");\r\n//#endif\r\n";
        const file = writeFile("encoded.ts", content);
        const processed = "//#ifdef DEBUG\r\n//#:(%!DEBUG) /** %40internal */\r\n//#:(%!DEBUG) this.%23a = \"50%25 %2540 \u00e9\";\r\n//#:(!DEBUG) debug(\"%23\");\r\n//#endif\r\n";

        // Processing it again doesn't change it
        [ 1, 1 ].forEach((expected) => {
            processFile({ defs: {} }, false, file);
            expect(readFile(file)).equals(processed);
            expect(updated.length).equals(expected);
        });

        processFile({ defs: {} }, true, file);
        expect(readFile(file)).equals(content);
        expect(errors).to.deep.equal([]);
    });
});
