/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { expect } from "@nevware21/tripwire";
import { rollup, Plugin, RollupLog } from "rollup";
import typescript from "rollup-plugin-typescript2";
import { processSource, rollupPreProc } from "../../src/index";
import { createTempDir, findPosition, originalPosition, removeTempDir, sourcePosition } from "./testUtils";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface IBuildResult {
    code: string;
    map: any;
    warnings: RollupLog[];
}

/**
 * Writes the files (named relative to `dir`) to disk, as rollup-plugin-typescript2 reads the tsconfig.json,
 * and the modules that it has not compiled yet (such as those that a module imports), from disk.
 */
function writeFiles(dir: string, files: { [name: string]: string }) {
    Object.keys(files).forEach((name) => {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, files[name], "utf-8");
    });
}

function build(dir: string, plugins: Plugin[]): Promise<IBuildResult> {
    const warnings: RollupLog[] = [];
    return rollup({
        input: path.join(dir, "src", "main.ts"),
        plugins,
        onwarn: (warning) => {
            warnings.push(warning);
        }
    }).then((bundle) => {
        return bundle.generate({ format: "es", sourcemap: true }).then((output) => {
            return bundle.close().then(() => {
                return { code: output.output[0].code, map: output.output[0].map, warnings };
            });
        });
    });
}

function expectBuildError(result: Promise<IBuildResult>, check: (err: any, message: string) => void): Promise<void> {
    return result.then(() => {
        throw new Error("The build did not fail");
    }, (err) => {
        // Without the colors of the TypeScript diagnostics (an ESC character followed by `[<codes>m`)
        check(err, String(err && err.message).split("\u001b").map((part, idx) => idx ? part.replace(/^\[[0-9;]*m/, "") : part).join(""));
    });
}

/**
 * Returns the code lines of the output, without comment lines and empty lines.
 */
function codeLines(code: string): string[] {
    return code.split(/\r\n|\r|\n/).map((line) => line.trim()).filter((line) => line && line.indexOf("//") !== 0);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("rollup build with rollup-plugin-typescript2", function () {
    // Each build compiles the modules with TypeScript
    this.timeout(60000);

    let dir: string;

    // rollup-plugin-typescript2 compiles the code that it receives from the plugins before it (in its transform
    // hook), with the tsconfig.json of the test folder, and without its cache (which would otherwise be written
    // to the node_modules folder of the current folder)
    const rpt2 = () => typescript({ cwd: dir, tsconfig: path.join(dir, "tsconfig.json"), cacheRoot: path.join(dir, ".rpt2_cache"), clean: true });

    beforeEach(() => {
        dir = createTempDir("rollup-pre-proc-rpt2-");
        writeFiles(dir, {
            // Below the ES2022 target, a class field with a value is moved into the constructor
            "tsconfig.json": JSON.stringify({
                compilerOptions: { target: "ES2017", module: "ESNext", moduleResolution: "node", strict: true, sourceMap: true },
                include: [ "src/**/*.ts" ]
            }, null, 2)
        });
    });

    afterEach(() => {
        removeTempDir(dir);
    });

    describe("a call of a function that is declared in an excluded block", () => {
        const main =
            "//# ifdef DEBUG\n" +
            "function debugLog(message: string): void {\n" +
            "    console.log(message);\n" +
            "}\n" +
            "//# endif\n" +
            "\n" +
            "export function run(value: number): number {\n" +
            "    debugLog(\"run \" + value);\n" +
            "    return value * 2;\n" +
            "}\n";

        beforeEach(() => {
            writeFiles(dir, { "src/main.ts": main });
        });

        it("fails the type check when the plugin is listed before rollup-plugin-typescript2", () => {
            return expectBuildError(build(dir, [ rollupPreProc({ definitions: {} }), rpt2() ]), (err, message) => {
                expect(err.plugin).equals("rpt2");
                expect(message).contains("main.ts:8:5");
                expect(message).contains("TS2304: Cannot find name 'debugLog'.");
            });
        });

        it("reports the type error at the line of the code without the excluded lines with removeExcluded", () => {
            return expectBuildError(build(dir, [ rollupPreProc({ definitions: {}, removeExcluded: true }), rpt2() ]), (err, message) => {
                expect(err.plugin).equals("rpt2");
                expect(message).contains("main.ts:3:5");
                expect(message).contains("TS2304: Cannot find name 'debugLog'.");
            });
        });

        it("passes the type check when the block is included", () => {
            return build(dir, [ rollupPreProc({ definitions: { DEBUG: true } }), rpt2() ]).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(codeLines(result.code)).to.deep.equal([
                    "function debugLog(message) {",
                    "console.log(message);",
                    "}",
                    "function run(value) {",
                    "debugLog(\"run \" + value);",
                    "return value * 2;",
                    "}",
                    "export { run };"
                ]);
            });
        });

        it("is type checked with the block when rollup-plugin-typescript2 is listed first, so the build passes without the function", () => {
            return build(dir, [ rpt2(), rollupPreProc({ definitions: {} }) ]).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(result.code).contains("//#:(!DEBUG) function debugLog(message) {");
                expect(codeLines(result.code)).to.deep.equal([
                    "function run(value) {",
                    "debugLog(\"run \" + value);",
                    "return value * 2;",
                    "}",
                    "export { run };"
                ]);
            });
        });
    });

    describe("an import of a function that another module declares in an excluded block", () => {
        beforeEach(() => {
            writeFiles(dir, {
                "src/main.ts":
                    "import { helper } from \"./helper\";\n" +
                    "\n" +
                    "export function run(value: number): number {\n" +
                    "    helper(value);\n" +
                    "    return value * 2;\n" +
                    "}\n",
                "src/helper.ts":
                    "//# ifdef DEBUG\n" +
                    "export function helper(value: number): void {\n" +
                    "    console.log(value);\n" +
                    "}\n" +
                    "//# endif\n" +
                    "\n" +
                    "export const version = 1;\n"
            });
        });

        it("is reported by rollup as a missing export, as the importing module is type checked against the other module on disk", () => {
            return expectBuildError(build(dir, [ rollupPreProc({ definitions: {} }), rpt2() ]), (err, message) => {
                expect(err.code).equals("MISSING_EXPORT");
                expect(message).contains("\"helper\" is not exported by");
                expect(message).not.contains("TS2");
            });
        });

        it("builds when the block is included", () => {
            return build(dir, [ rollupPreProc({ definitions: { DEBUG: true } }), rpt2() ]).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(codeLines(result.code)).contains("helper(value);");
                expect(codeLines(result.code)).contains("console.log(value);");
            });
        });
    });

    describe("an import that is only used in an excluded block", () => {
        beforeEach(() => {
            writeFiles(dir, {
                "src/main.ts":
                    "import { trace } from \"./trace\";\n" +
                    "\n" +
                    "export function run(value: number): number {\n" +
                    "    //# ifdef DEBUG\n" +
                    "    trace(\"run \" + value);\n" +
                    "    //# endif\n" +
                    "    return value * 2;\n" +
                    "}\n",
                "src/trace.ts":
                    "console.log(\"trace loaded\");\n" +
                    "\n" +
                    "export function trace(message: string): void {\n" +
                    "    console.log(message);\n" +
                    "}\n"
            });
        });

        it("is dropped by TypeScript when the plugin is listed before rollup-plugin-typescript2, so rollup does not load the module", () => {
            return build(dir, [ rollupPreProc({ definitions: {} }), rpt2() ]).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(codeLines(result.code)).to.deep.equal([
                    "function run(value) {",
                    "return value * 2;",
                    "}",
                    "export { run };"
                ]);
            });
        });

        it("is kept when rollup-plugin-typescript2 is listed first, so rollup still loads the module and keeps its side effects", () => {
            return build(dir, [ rpt2(), rollupPreProc({ definitions: {} }) ]).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(codeLines(result.code)).contains("console.log(\"trace loaded\");");
                expect(result.code).contains("//#:(!DEBUG) trace(\"run \" + value);");
            });
        });
    });

    describe("code that the ts-preproc CLI commented out", () => {
        const main =
            "//# ifdef DEBUG\n" +
            "import { trace } from \"./trace\";\n" +
            "//# endif\n" +
            "\n" +
            "export function run(value: number): number {\n" +
            "    //# ifdef DEBUG\n" +
            "    const text: string = \"run \" + value;\n" +
            "    trace(text);\n" +
            "    //# endif\n" +
            "    return value * 2;\n" +
            "}\n";

        beforeEach(() => {
            // The file as the ts-preproc CLI leaves it when DEBUG is not defined, which is what the plugin
            // writes in comment-out mode
            const processed = processSource(main, { definitions: {} }, "main.ts");
            expect(processed.code).contains("//#:(!DEBUG) import { trace } from \"./trace\";");
            writeFiles(dir, {
                "src/main.ts": processed.code,
                "src/trace.ts":
                    "export function trace(message: string): void {\n" +
                    "    console.log(message);\n" +
                    "}\n"
            });
        });

        it("is restored and compiled with other definitions when the plugin is listed before rollup-plugin-typescript2", () => {
            return build(dir, [ rollupPreProc({ definitions: { DEBUG: true } }), rpt2() ]).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(codeLines(result.code)).to.deep.equal([
                    "function trace(message) {",
                    "console.log(message);",
                    "}",
                    "function run(value) {",
                    "const text = \"run \" + value;",
                    "trace(text);",
                    "return value * 2;",
                    "}",
                    "export { run };"
                ]);
            });
        });

        it("fails the build when rollup-plugin-typescript2 is listed first, as the restored code is still TypeScript", () => {
            return expectBuildError(build(dir, [ rpt2(), rollupPreProc({ definitions: { DEBUG: true } }) ]), (err) => {
                expect(err.code).equals("PARSE_ERROR");
            });
        });
    });

    describe("blocks whose directives TypeScript drops or moves", () => {
        // TypeScript drops the comments after the last member of a class and those in front of an interface
        const main =
            "export class Counter {\n" +
            "    private count = 0;\n" +
            "\n" +
            "    public increment(): number {\n" +
            "        return ++this.count;\n" +
            "    }\n" +
            "\n" +
            "    //# ifdef DEBUG\n" +
            "    public dump(): void {\n" +
            "        console.log(\"count: \" + this.count);\n" +
            "    }\n" +
            "    //# endif\n" +
            "}\n" +
            "\n" +
            "//# ifdef DEBUG\n" +
            "export interface IDebug {\n" +
            "    dump(): void;\n" +
            "}\n" +
            "//# endif\n" +
            "\n" +
            "export function create(): Counter {\n" +
            "    return new Counter();\n" +
            "}\n";

        const excluded = [
            "class Counter {",
            "constructor() {",
            "this.count = 0;",
            "}",
            "increment() {",
            "return ++this.count;",
            "}",
            "}",
            "function create() {",
            "return new Counter();",
            "}",
            "export { Counter, create };"
        ];

        beforeEach(() => {
            writeFiles(dir, { "src/main.ts": main });
        });

        it("are applied to the TypeScript source when the plugin is listed before rollup-plugin-typescript2", () => {
            return build(dir, [ rollupPreProc({ definitions: {} }), rpt2() ]).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(codeLines(result.code)).to.deep.equal(excluded);
                expect(result.code).contains("//#:(!DEBUG) public dump(): void {");
                expect(result.code).contains("//#:(!DEBUG) export interface IDebug {");

                return build(dir, [ rollupPreProc({ definitions: {}, removeExcluded: true }), rpt2() ]);
            }).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(result.code).not.contains("//#:");
                expect(result.code).not.contains("//# ifdef");
                expect(result.code).not.contains("//# endif");
                expect(codeLines(result.code)).to.deep.equal(excluded);

                return build(dir, [ rollupPreProc({ definitions: { DEBUG: true } }), rpt2() ]);
            }).then((result) => {
                expect(result.warnings).to.deep.equal([]);
                expect(codeLines(result.code)).contains("dump() {");
                expect(codeLines(result.code)).contains("console.log(\"count: \" + this.count);");
            });
        });

        it("maps the output back to the TypeScript source", () => {
            return build(dir, [ rollupPreProc({ definitions: {}, removeExcluded: true }), rpt2() ]).then((result) => {
                const sources: string[] = result.map.sources;
                const mainIdx = sources.indexOf(sources.filter((source) => /main\.ts$/.test(source))[0]);
                expect(mainIdx >= 0).equals(true);

                [ "return ++this.count", "return new Counter()" ].forEach((text) => {
                    expect(originalPosition(result.map, findPosition(result.code, text)), text).to.deep.equal(sourcePosition(mainIdx, main, text));
                });
            });
        });

        it("fail the build when rollup-plugin-typescript2 is listed first, as the //# endif after the last member of the class is lost", () => {
            return expectBuildError(build(dir, [ rpt2(), rollupPreProc({ definitions: {} }) ]), (err) => {
                expect(err.code).equals("PARSE_ERROR");
            });
        });
    });
});
