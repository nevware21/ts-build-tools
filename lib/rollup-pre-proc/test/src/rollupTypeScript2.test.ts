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
import { rollup, Plugin, RollupCache, RollupLog } from "rollup";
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

    /**
     * The declaration file of the main.ts module, when the tsconfig.json has `declaration` set.
     */
    dts?: string;

    /**
     * The cache of the build, for a later build.
     */
    cache?: RollupCache;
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

function build(dir: string, plugins: Plugin[], cache?: RollupCache): Promise<IBuildResult> {
    const warnings: RollupLog[] = [];
    return rollup({
        input: path.join(dir, "src", "main.ts"),
        plugins,
        cache,
        onwarn: (warning) => {
            warnings.push(warning);
        }
    }).then((bundle) => {
        return bundle.generate({ format: "es", sourcemap: true }).then((output) => {
            return bundle.close().then(() => {
                const dts = output.output.filter((file) => /main\.d\.ts$/.test(file.fileName))[0];
                return { code: output.output[0].code, map: output.output[0].map, warnings, dts: dts && String((dts as any).source), cache: bundle.cache };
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

    describe("modules restored from the cache of an earlier build", () => {
        // The branches of mode.ts declare the same name, and log.ts calls a function that does not exist, so
        // neither of them compiles with all of its blocks (as it is on disk)
        const files = {
            "src/main.ts": "import { mode } from \"./mode\";\nimport { log } from \"./log\";\nimport { plain } from \"./plain\";\nexport const value = [ mode, log(), plain ];\n",
            "src/mode.ts": "//# ifdef DEBUG\nexport const mode: string = \"debug\";\n//# else\nexport const mode: string = \"release\";\n//# endif\n",
            "src/log.ts": "export function log(): number {\n    //# ifdef DEBUG\n    debugLog(\"log\");\n    //# endif\n    return 1;\n}\n",
            "src/plain.ts": "//# ifndef DEBUG\nexport const plain = 2;\n//# endif\n"
        };

        // Lists the modules that each build transforms
        let transformed: string[];
        const spy: Plugin = {
            name: "spy",
            transform: (code, id) => {
                transformed.push(path.basename(id));
                return null;
            }
        };

        beforeEach(() => {
            transformed = [];
            writeFiles(dir, files);
        });

        it("are type checked without their excluded blocks", () => {
            // With a new plugin for each build, and with the same ones
            const plugins = () => [ rollupPreProc({ definitions: {} }), spy, rpt2() ];
            const same = plugins();
            return build(dir, same).then((first) => {
                expect(first.warnings).to.deep.equal([]);
                expect(transformed.sort()).to.deep.equal([ "log.ts", "main.ts", "mode.ts", "plain.ts" ]);
                expect(codeLines(first.code)).contains("const mode = \"release\";");

                transformed = [];
                return build(dir, plugins(), first.cache).then((second) => {
                    expect(second.warnings).to.deep.equal([]);
                    expect(second.code).equals(first.code);

                    // Only the modules whose code the plugin changed are transformed again
                    expect(transformed.sort()).to.deep.equal([ "log.ts", "mode.ts" ]);

                    transformed = [];
                    return build(dir, same, second.cache);
                }).then((third) => {
                    expect(third.warnings).to.deep.equal([]);
                    expect(third.code).equals(first.code);
                    expect(transformed.sort()).to.deep.equal([ "log.ts", "mode.ts" ]);
                });
            });
        });

        it("are type checked without their excluded blocks when only one of several rollup-pre-proc plugins changes them", () => {
            const plugins = () => [ rollupPreProc({ definitions: {}, include: "**/log.ts" }), rollupPreProc({ definitions: {}, exclude: "**/log.ts", removeExcluded: true }), spy, rpt2() ];
            return build(dir, plugins()).then((first) => {
                transformed = [];
                return build(dir, plugins(), first.cache).then((second) => {
                    expect(second.warnings).to.deep.equal([]);
                    expect(second.code).equals(first.code);

                    // removeExcluded also removes the directive lines, so it also changes plain.ts
                    expect(transformed.sort()).to.deep.equal([ "log.ts", "mode.ts", "plain.ts" ]);
                });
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

    describe("an excluded declaration that has the @internal tag, with the stripInternal option", () => {
        // TypeScript leaves out a declaration when any of the comments in front of it has the text of the tag
        const main =
            "//# ifdef DEBUG\n" +
            "/**\n" +
            " * Writes the state\n" +
            " * @internal\n" +
            " */\n" +
            "export function dump(): void {}\n" +
            "//# endif\n" +
            "export function run(): void {}\n" +
            "\n" +
            "export interface IOptions {\n" +
            "    //# ifdef DEBUG\n" +
            "    /** @internal */\n" +
            "    trace: boolean;\n" +
            "    //# endif\n" +
            "    name: string;\n" +
            "}\n" +
            "\n" +
            "//# ifdef DEBUG\n" +
            "import \"@internal/debug\";\n" +
            "//# endif\n" +
            "export const version: number = 1;\n";

        // The file as the ts-preproc CLI leaves it when DEBUG is not defined, and as version 0.1.5 left it, which
        // did not encode the lines
        const cliMain = processSource(main, { definitions: {} }).code;
        const cliMain015 = cliMain.replace(/%40/g, "@").replace(/\(%!/g, "(!");

        // Without the comments
        const declarations = (result: IBuildResult) => codeLines(result.dts.replace(/\/\*[^]*?\*\//g, ""));

        const expected = [
            "export declare function run(): void;",
            "export interface IOptions {",
            "name: string;",
            "}",
            "export declare const version: number;"
        ];

        function buildAll(plugins: () => Plugin[], check: (result: IBuildResult, source: string) => void): Promise<void> {
            return [ main, cliMain, cliMain015 ].reduce((promise: Promise<void>, source) => {
                return promise.then(() => {
                    writeFiles(dir, { "src/main.ts": source });
                    return build(dir, plugins());
                }).then((result) => {
                    expect(result.warnings).to.deep.equal([]);
                    check(result, source);
                });
            }, Promise.resolve());
        }

        beforeEach(() => {
            writeFiles(dir, {
                "tsconfig.json": JSON.stringify({
                    compilerOptions: { target: "ES2017", module: "ESNext", moduleResolution: "node", strict: true, declaration: true, stripInternal: true },
                    include: [ "src/**/*.ts" ]
                }, null, 2)
            });
        });

        it("does not remove the declaration that follows it from the declaration file", () => {
            return buildAll(() => [ rollupPreProc({ definitions: {} }), rpt2() ], (result, source) => {
                expect(declarations(result), source).to.deep.equal(expected);
            }).then(() => buildAll(() => [ rollupPreProc({ definitions: {}, removeExcluded: true }), rpt2() ], (result, source) => {
                expect(declarations(result), source).to.deep.equal(expected);
            }));
        });

        it("is still internal when a later rollup-pre-proc plugin restores it", () => {
            const plugins = () => [ rollupPreProc({ definitions: {} }), rollupPreProc({ definitions: { DEBUG: true } }), rpt2() ];
            const external: Plugin = { name: "external", resolveId: (source) => source === "@internal/debug" ? { id: source, external: true } : null };
            return buildAll(() => [ external, ...plugins() ], (result, source) => {
                expect(codeLines(result.code), source).contains("import '@internal/debug';");
                expect(codeLines(result.code), source).contains("function dump() { }");
                expect(declarations(result).filter((line) => /dump|trace/.test(line)), source).to.deep.equal([]);
                expect(declarations(result), source).contains("export declare function run(): void;");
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
