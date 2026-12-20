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
import * as preProc from "@nevware21/ts-preproc";
import { rollupPreProc } from "../../src/index";
import { IRollupPreProcOptions } from "../../src/interfaces";
import { getTransformKey, isInFolders, isInSourceGroup, isSameFile, resolveConfig, stripQuery } from "../../src/processSource";
import { captureErrors, createTempDir, findGitRoot, findPosition, getLineEnd, LF_LINE_END, originalPosition, removeLink, removeTempDir, sourcePosition, writeConfig } from "./testUtils";

// ---------------------------------------------------------------------------
// Plugin shape
// ---------------------------------------------------------------------------

describe("rollupPreProc - plugin shape", () => {
    it("returns an object with the correct plugin name", () => {
        const plugin = rollupPreProc();
        expect(plugin.name).equals("rollup-pre-proc");
    });

    it("exposes a transform hook by default (processFiles defaults to true)", () => {
        const plugin = rollupPreProc({});
        expect(typeof plugin.transform).equals("function");
    });

    it("exposes a renderChunk hook", () => {
        const plugin = rollupPreProc({});
        expect(typeof plugin.renderChunk).equals("function");
    });

    it("still exposes transform when processFiles is explicitly true", () => {
        const plugin = rollupPreProc({ processFiles: true });
        expect(typeof plugin.transform).equals("function");
    });

    it("runs before the plugins of Vite, which compile TypeScript without keeping the directives", () => {
        const plugin: any = rollupPreProc();
        expect(plugin.enforce).equals("pre");

        // Can be changed in a copy of the plugin
        const copy = { ...plugin, enforce: "post" };
        expect(copy.transform.call({}, "// #ifdef DEBUG\nconst x = 1;\n// #endif\n", "/src/a.ts").code).contains("//#:(!DEBUG) const x = 1;");
    });
});

// ---------------------------------------------------------------------------
// transform hook
// ---------------------------------------------------------------------------

describe("rollupPreProc - transform hook", () => {
    function callTransform(plugin: any, code: string, id: string) {
        return (plugin.transform as Function).call({}, code, id);
    }

    it("returns null when source has no directives", () => {
        const plugin = rollupPreProc({ definitions: { DEBUG: true } });
        const result = callTransform(plugin, "const x = 1;\n", "/src/file.ts");
        expect(result).equals(null);
    });

    it("reports the problems as warnings with their line, and an invalid #if expression as an error", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const warnings: any[] = [];
        const errors: any[] = [];
        const ctx = {
            warn: (message: string, pos: any) => {
                warnings.push({ message, pos });
            },
            error: (message: string, pos: any): never => {
                errors.push({ message, pos });
                throw new Error(message);
            }
        };

        (plugin.transform as Function).call(ctx, "a();\n// #endfi\n// #ifdef A\nb();\n", "/src/a.ts");
        expect(warnings).to.deep.equal([
            { message: "Unknown/Unsupported directive [endfi]", pos: { line: 2, column: 0 } },
            { message: "#ifdef is not closed by an #endif", pos: { line: 3, column: 0 } }
        ]);

        expect(() => (plugin.transform as Function).call(ctx, "a();\n// #if A &&\nb();\n// #endif\n", "/src/a.ts")).throws("Invalid #if expression [A &&]");
        expect(errors.length).equals(1);
        expect(errors[0].message).contains("Invalid #if expression [A &&]");
        expect(errors[0].pos).to.deep.equal({ line: 2, column: 0 });
    });

    it("throws the error for an invalid #if expression without a rollup context", () => {
        const plugin = rollupPreProc({ definitions: {} });
        let caught: any = null;
        try {
            (plugin.transform as Function).call({}, "a();\n// #if A &&\nb();\n// #endif\n", "/src/a.ts");
        } catch (e) {
            caught = e;
        }

        expect(caught && caught.message).contains("Invalid #if expression [A &&]");
        expect(caught.line).equals(2);
    });

    it("writes the problems to console.error without a rollup context", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const { result, errors } = captureErrors(() => (plugin.transform as Function).call({}, "a();\n// #endfi\n", "/src/a.ts"));
        expect(result).equals(null);
        expect(errors).to.deep.equal([ "Unknown/Unsupported directive [endfi] (line 2)" ]);
    });

    it("resolves relative include / exclude patterns against cwd", () => {
        const base = path.resolve(os.tmpdir(), "rpp-cwd");
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";

        let plugin = rollupPreProc({ definitions: {}, cwd: base, include: [ "src/**/*.ts" ], exclude: [ "src/skip/**" ] });
        expect(callTransform(plugin, code, path.join(base, "src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, code, path.join(base, "src/skip/b.ts"))).equals(null);
        expect(callTransform(plugin, code, path.join(base, "other/src/a.ts"))).equals(null);
        expect(callTransform(plugin, code, path.join(process.cwd(), "src/a.ts"))).equals(null);

        // And against process.cwd() without cwd
        plugin = rollupPreProc({ definitions: {}, include: [ "src/**/*.ts" ] });
        expect(callTransform(plugin, code, path.join(process.cwd(), "src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, code, path.join(base, "src/a.ts"))).equals(null);
    });

    it("passes an error thrown by this.warn on unchanged (warnings treated as errors)", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const warnError = new Error("A warning");
        let errorCalled = false;
        const ctx = {
            warn: (): void => {
                throw warnError;
            },
            error: (): never => {
                errorCalled = true;
                throw new Error("error() was called");
            }
        };

        // A problem on a directive line, on another line and at the end of the file
        [ "a();\n// #endif\n", "a();\n// #endfi\n", "// #ifdef A\na();\n" ].forEach((code) => {
            let caught: any = null;
            try {
                (plugin.transform as Function).call(ctx, code, "/src/a.ts");
            } catch (e) {
                caught = e;
            }

            expect(caught === warnError, code).equals(true);
        });

        expect(errorCalled).equals(false);
    });

    it("transforms a matching file when a directive is present", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code =
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n";
        const result = callTransform(plugin, code, "/src/file.ts");
        expect(result.code).equals(
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG) console.log('debug');\n" +
            "// #endif\n");
        expect(typeof result.map).equals("object");
    });

    it("returns null when processFiles is false", () => {
        const plugin = rollupPreProc({ processFiles: false, definitions: {} });
        const code =
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n";
        const result = callTransform(plugin, code, "/src/file.ts");
        expect(result).equals(null);
    });

    it("filters by include pattern — included file is transformed", () => {
        const plugin = rollupPreProc({
            definitions: {},
            include: ["**/*.ts"]
        });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/src/module.ts");
        expect(result !== null).equals(true);
    });

    it("filters by include pattern — excluded file is skipped", () => {
        const plugin = rollupPreProc({
            definitions: {},
            include: ["**/*.ts"]
        });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/src/module.js");
        expect(result).equals(null);
    });

    it("respects exclude pattern", () => {
        const plugin = rollupPreProc({
            definitions: {},
            exclude: ["**/*.test.ts"]
        });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        expect(callTransform(plugin, code, "/src/file.test.ts")).equals(null);
        expect(callTransform(plugin, code, "/src/file.ts")).not.equals(null);
    });

    it("processes the .ts, .tsx, .js and .jsx files by default", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        [ "/src/a.ts", "/src/a.tsx", "/src/a.js", "/src/a.jsx", "/src/sub/a.d.ts" ].forEach((id) => {
            expect(callTransform(plugin, code, id), id).not.equals(null);
        });
        [ "/src/a.mjs", "/src/a.cjs", "/src/a.mts", "/src/a.json", "/src/a.ts.map", "/src/a.TS" ].forEach((id) => {
            expect(callTransform(plugin, code, id), id).equals(null);
        });
    });

    it("skips node_modules by default", () => {
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        expect(callTransform(rollupPreProc({ definitions: {} }), code, "/repo/node_modules/some-lib/file.js")).equals(null);

        // Setting exclude replaces the default
        expect(callTransform(rollupPreProc({ definitions: {}, exclude: [] }), code, "/repo/node_modules/some-lib/file.js")).not.equals(null);
    });

    it("applies remove mode when removeExcluded is true", () => {
        const plugin = rollupPreProc({ definitions: {}, removeExcluded: true });
        const code =
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n" +
            "const x = 1;\n";
        const result = callTransform(plugin, code, "/src/file.ts");
        expect(result.code).equals("const x = 1;\n");
    });

    it("returns a source map with the file id as source", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/src/my-file.ts");
        expect(result !== null).equals(true);
        expect(result.map.sources[0]).equals("/src/my-file.ts");
    });

    /**
     * Calls the transform hook with the context of a version of rollup.
     */
    function callTransformIn(rollupVersion: string, plugin: any, code: string, id: string) {
        return (plugin.transform as Function).call({ meta: { rollupVersion } }, code, id);
    }

    it("returns a null map for Rollup 4 and 5 when the lines are only commented out, as no code is moved", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\n\nconst x = a / b; // $ { }\n// #endif\nconst y = `${1}`; /* a */\n";
        expect(callTransformIn("4.70.0", plugin, code, "/src/my-file.ts")).to.deep.equal({
            code: "// #ifdef DEBUG\n//#:(!DEBUG) \n//#:(!DEBUG) const x = a / b; // $ { }\n// #endif\nconst y = `${1}`; /* a */\n",
            map: null
        });

        // Not when a line is also restored or removed
        expect(callTransformIn("4.70.0", plugin, code + "//#:(!A) z();\n", "/src/my-file.ts").map.mappings).not.equals("");
        expect(callTransformIn("4.70.0", rollupPreProc({ definitions: {}, removeExcluded: true }), code, "/src/my-file.ts").map.mappings).not.equals("");

        // Nor for a version that looks for the positions in another way (such as Rollup 3), or that is
        // not known
        [ "4.55.0", "4.100.1", "5.0.0", "5.2.1" ].forEach((version) => {
            expect(callTransformIn(version, plugin, code, "/src/my-file.ts").map, version).equals(null);
        });
        [ "3.29.4", "4.0.0", "4.54.9", "4.6.55", "6.60.0", "14.60.0", "15.0.0", "2.79.1", "", undefined ].forEach((version) => {
            expect(callTransformIn(version, plugin, code, "/src/my-file.ts").map !== null, String(version)).equals(true);
        });
    });

    it("returns a null map when the commented out lines are encoded, unless their code may still be used", () => {
        const getCode = (line: string) => "// #ifdef DEBUG\n" + line + "\n// #endif\nconst y = 2;\n";
        [ "debug(); // #__PURE__", "//#:(!DEBUG) debug(); // #__PURE__" ].forEach((line) => {
            [ "4.70.0", "5.2.1" ].forEach((version) => {
                expect(callTransformIn(version, rollupPreProc({ definitions: {} }), getCode(line), "/src/my-file.ts"), version + ": " + line).to.deep.equal({
                    code: getCode("//#:(%!DEBUG) debug(); // %23__PURE__"),
                    map: null
                });
            });
        });

        // Nor when the code of a line that is not changed may be used
        const unchanged = getCode("//#:(!DEBUG) a comment */ used();\ndebug();");
        expect(callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), unchanged, "/src/my-file.ts")).to.deep.equal({
            code: getCode("//#:(!DEBUG) a comment */ used();\n//#:(!DEBUG) debug();"),
            map: null
        });

        // The code after the annotation is moved, also in a line that was already commented out
        [ "", "//#:(!DEBUG) " ].forEach((prefix) => {
            const code = getCode(prefix + "#__PURE__ */ used();");
            const result = callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), code, "/src/my-file.ts");
            expect(result.code, prefix).equals(getCode("//#:(%!DEBUG) %23__PURE__ */ used();"));
            expect(originalPosition(result.map, findPosition(result.code, "used")), prefix).to.deep.equal(sourcePosition(0, code, "used"));

            // As in the text of JSX
            const jsx = getCode(prefix + "#__PURE__ {used()}");
            const jsxResult = callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), jsx, "/src/my-file.tsx");
            expect(originalPosition(jsxResult.map, findPosition(jsxResult.code, "used")), prefix).to.deep.equal(sourcePosition(0, jsx, "used"));
        });
    });

    it("returns a source map when the build has more than one rollup-pre-proc plugin, as another one may restore the lines", () => {
        const plugin: any = rollupPreProc({ definitions: {} });
        const other: any = rollupPreProc({ definitions: { DEBUG: true } });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\nconst y = 2;\n";
        [ "4.70.0", "5.2.1" ].forEach((version) => {
            const transformWith = (plugins: any[]) => {
                plugin.options.handler({ plugins });
                plugin.buildStart.call({}, { plugins });
                return callTransformIn(version, plugin, code, "/src/my-file.ts");
            };

            const result = transformWith([ plugin, { name: "other" }, other ]);
            expect(result.code, version).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\nconst y = 2;\n");
            expect(originalPosition(result.map, findPosition(result.code, "y = 2")), version).to.deep.equal(sourcePosition(0, code, "y = 2"));

            // Not for the next build, which only has other plugins
            expect(transformWith([ plugin, { name: "other" } ]).map, version).equals(null);
        });
    });

    it("returns a source map when the code of a commented out line may still be used", () => {
        // The text of each excluded line, whose code starts after the //#:
        [
            "a comment */ used();",                 // Ends a block comment
            "text`; used();",                       // Ends a template literal
            "text ${used()}",                       // An expression of a template literal
            "a(); \u2028 used();",                  // A line separator ends the // comment
            "a(); \u2029 used();"
        ].forEach((line) => {
            const code = "// #ifdef DEBUG\n" + line + "\n// #endif\n";
            const result = callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), code, "/src/my-file.ts");
            expect(result.code, line).equals("// #ifdef DEBUG\n//#:(!DEBUG) " + line + "\n// #endif\n");
            expect(originalPosition(result.map, findPosition(result.code, "used()")), line).to.deep.equal(sourcePosition(0, code, "used()"));

            // Without source maps the map is left out, as a null map would not match
            const noMap = callTransformIn("4.70.0", rollupPreProc({ definitions: {}, sourceMap: false }), code, "/src/my-file.ts");
            expect(noMap, line).to.deep.equal({ code: result.code });
            expect("map" in noMap, line).equals(false);
        });

        // The text of JSX has no comments
        const jsx = "// #ifdef DEBUG\n{used()}\n// #endif\n";
        [ "/src/a.tsx", "/src/a.jsx", "/src/a.tsx?t=1", "/src/a.js", "/src/a.ts", "/src/tsx.ts" ].forEach((id) => {
            const isJsx = /\.[jt]sx(\?|$)/.test(id);
            const result = callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), jsx, id);
            expect(result.map !== null, id).equals(isJsx);
            expect("map" in callTransformIn("4.70.0", rollupPreProc({ definitions: {}, sourceMap: false }), jsx, id), id).equals(!isJsx);
        });
    });

    it("treats the code of any module as JSX when rollup's jsx option is set", () => {
        // Such as a .js module, where the text of JSX has no comments either
        const code = "// #ifdef DEBUG\n{used()}\n// #endif\n";
        const transformWith = (plugin: any, jsx: any) => {
            plugin.buildStart.call({}, { plugins: [ plugin ], jsx });
            return callTransformIn("4.70.0", plugin, code, "/src/a.js");
        };

        const result = transformWith(rollupPreProc({ definitions: {} }), { mode: "preserve" });
        expect(result.code).equals("// #ifdef DEBUG\n//#:(!DEBUG) {used()}\n// #endif\n");
        expect(originalPosition(result.map, findPosition(result.code, "used()"))).to.deep.equal(sourcePosition(0, code, "used()"));
        const noMap = transformWith(rollupPreProc({ definitions: {}, sourceMap: false }), { mode: "preserve" });
        expect(noMap).to.deep.equal({ code: result.code });
        expect("map" in noMap).equals(false);

        // Not when it is not set (rollup passes false)
        [ false, undefined ].forEach((jsx) => {
            expect(transformWith(rollupPreProc({ definitions: {} }), jsx).map, String(jsx)).equals(null);
            expect(transformWith(rollupPreProc({ definitions: {}, sourceMap: false }), jsx).map, String(jsx)).equals(null);
        });

        // Each build reads it again (watch mode)
        const plugin = rollupPreProc({ definitions: {} });
        expect(transformWith(plugin, { mode: "preserve" }).map !== null).equals(true);
        expect(transformWith(plugin, false).map).equals(null);
    });

    it("reads rollup's jsx option before the buildStart hook", () => {
        // An earlier plugin may load a module in its buildStart hook, which then transforms the module
        // before the buildStart hook of this plugin is called
        const code = "// #ifdef DEBUG\n{used()}\n// #endif\n";
        const transformWith = (plugin: any, rawOptions: any) => {
            // After the options hooks of the other plugins, which may set it, and without changing the options
            expect(plugin.options.order).equals("post");
            expect(plugin.options.handler.call({}, rawOptions)).equals(null);
            return callTransformIn("4.70.0", plugin, code, "/src/a.js");
        };

        const result = transformWith(rollupPreProc({ definitions: {} }), { jsx: "preserve" });
        expect(result.code).equals("// #ifdef DEBUG\n//#:(!DEBUG) {used()}\n// #endif\n");
        expect(originalPosition(result.map, findPosition(result.code, "used()"))).to.deep.equal(sourcePosition(0, code, "used()"));
        const noMap = transformWith(rollupPreProc({ definitions: {}, sourceMap: false }), { jsx: { mode: "preserve" } });
        expect(noMap).to.deep.equal({ code: result.code });
        expect("map" in noMap).equals(false);

        // Not when it is not set
        [ { jsx: false }, {}, undefined ].forEach((rawOptions) => {
            expect(transformWith(rollupPreProc({ definitions: {} }), rawOptions).map, JSON.stringify(rawOptions)).equals(null);
        });

        // Each build reads it again (watch mode)
        const plugin = rollupPreProc({ definitions: {} });
        expect(transformWith(plugin, { jsx: "preserve" }).map !== null).equals(true);
        expect(transformWith(plugin, {}).map).equals(null);
    });

    it("returns a source map when a commented out line ends with a CR only", () => {
        // Rollup 4 and MagicString only count an LF as the end of a line, so the code after the CR
        // (up to the next LF) was moved
        const code = "function a() {\r// #ifdef DEBUG\rdebug();\r// #endif\rreturn used();\r}\n";
        const result = callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), code, "/src/my-file.ts");
        expect(result.code).equals("function a() {\r// #ifdef DEBUG\r//#:(!DEBUG) debug();\r// #endif\rreturn used();\r}\n");
        expect(originalPosition(result.map, findPosition(result.code, "used()", LF_LINE_END))).to.deep.equal(sourcePosition(0, code, "used()", LF_LINE_END));

        // Without source maps the map is left out
        const noMap = callTransformIn("4.70.0", rollupPreProc({ definitions: {}, sourceMap: false }), code, "/src/my-file.ts");
        expect(noMap).to.deep.equal({ code: result.code });
        expect("map" in noMap).equals(false);

        // Not when the line ends with a CR LF or an LF
        [ "\r\n", "\n" ].forEach((lineEnd) => {
            const other = code.replace(/\r/g, lineEnd);
            expect(callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), other, "/src/my-file.ts"), JSON.stringify(lineEnd)).to.deep.equal({
                code: result.code.replace(/\r/g, lineEnd),
                map: null
            });
        });

        // Nor when only another line (that is not commented out) ends with a CR
        const crOther = "function a() {\r// #ifdef DEBUG\ndebug();\n// #endif\nreturn used();\r}\n";
        expect(callTransformIn("4.70.0", rollupPreProc({ definitions: {} }), crOther, "/src/my-file.ts").map).equals(null);

        // Nor with Rollup 5.0.3 or later, which also counts the CR as the end of a line, so no code was moved
        [ undefined, false ].forEach((sourceMap) => {
            [ "5.0.3", "5.0.10", "5.1.0", "5.2.1" ].forEach((version) => {
                expect(callTransformIn(version, rollupPreProc({ definitions: {}, sourceMap }), code, "/src/my-file.ts"), version + ": " + sourceMap).to.deep.equal({
                    code: result.code,
                    map: null
                });
            });
            [ "5.0.0", "5.0.2" ].forEach((version) => {
                expect(callTransformIn(version, rollupPreProc({ definitions: {}, sourceMap }), code, "/src/my-file.ts"), version + ": " + sourceMap)
                    .to.deep.equal(sourceMap === false ? noMap : result);
            });
        });
    });

    it("counts the lines of the source map as the version of rollup does", () => {
        // Rollup 5.0.3 and later also count a CR, a line separator and a paragraph separator as the end of
        // a line, while the earlier versions only count an LF
        const lines = [ "start1('a b');", "// #ifdef DEBUG", "debug2();", "// #else", "other3();", "// #endif", "//#:(!A) rest4(); rest5();", "last6(); last7();", "" ];
        const codes = [ "\n", "\r\n", "\r" ].map((lineEnd) => lines.join(lineEnd));
        codes.push(lines.map((line, idx) => line + (idx < lines.length - 1 ? [ "\r", "\n", "\r\n" ][idx % 3] : "")).join(""));
        codes.push(codes[0].replace("a b", "a\u2028b\u2029c"));
        codes.push(codes[2].replace("a b", "a\u2028b\u2029c"));

        codes.forEach((code) => {
            [ false, true ].forEach((removeExcluded) => {
                const results = [ "4.70.0", "5.0.2", "5.0.3", "5.2.1" ].map((version) => {
                    const name = version + ", " + removeExcluded + ": " + JSON.stringify(code);
                    const lineEnd = getLineEnd(version);
                    const result = callTransformIn(version, rollupPreProc({ definitions: {}, removeExcluded }), code, "/src/my-file.ts");
                    [ "start1", "other3", "rest4", "rest5", "last6", "last7" ].forEach((text) => {
                        expect(originalPosition(result.map, findPosition(result.code, text, lineEnd)), name + ": " + text).to.deep.equal(sourcePosition(0, code, text, lineEnd));
                    });

                    // The map has the original source
                    expect(result.map.sources, name).to.deep.equal([ "/src/my-file.ts" ]);
                    expect(result.map.sourcesContent, name).to.deep.equal([ code ]);
                    return result;
                });

                // Only the map depends on the version, and only when the code has another end of a line
                results.forEach((result) => {
                    expect(result.code).equals(results[0].code);
                });
                expect(results[1].map).to.deep.equal(results[0].map);
                expect(results[3].map).to.deep.equal(results[2].map);
                expect(results[2].map.mappings === results[0].map.mappings, JSON.stringify(code)).equals(!/\r(?!\n)|\u2028/.test(code));
            });
        });
    });

    it("counts a CR and an LF that are joined by removing the text between them as one end of a line", () => {
        const codes = [
            // Removed lines, and restored lines that are empty
            "u1();\r// #define X\n\nu2(); u3();\nu4();\n",
            "u1();\r// #define X\r// #define Y\n// #undef Y\r\n\nu2(); u3();\ru4();\n",
            "u1();\r//#: \nu2(); u3();\nu4();\n",
            "//#: u1();\r//#: \n//#: u2(); u3();\r//#:\nu4();\n",
            // After a line that is commented out, which adds text
            "// #ifdef NOPE\nu0();\n// #endif\nu1();\r//#: \nu2(); u3();\nu4();\n",
            // Followed by another line that is removed
            "u1();\r// #ifdef NOPE\n\n// #endif\nu2(); u3();\nu4();\n",
            // Not joined
            "u1();\r// #define X\r\n\r\nu2(); u3();\n//#: \nu4();\n",
            "u1();\r// #define X\n\ru2(); u3();\r\ru4();\n",
            "\r// #define X\n\nu1(); u2();\r//#: u3();\nu4();\n"
        ];
        codes.forEach((code) => {
            [ false, true ].forEach((removeExcluded) => {
                [ "4.70.0", "5.0.2", "5.0.3", "5.2.1" ].forEach((version) => {
                    const lineEnd = getLineEnd(version);
                    const result = callTransformIn(version, rollupPreProc({ definitions: {}, removeExcluded }), code, "/src/my-file.ts");
                    if (result && result.map) {
                        [ "u1", "u2", "u3", "u4" ].forEach((text) => {
                            const name = version + ", " + removeExcluded + ": " + text + " in " + JSON.stringify(code);
                            expect(originalPosition(result.map, findPosition(result.code, text, lineEnd)), name).to.deep.equal(sourcePosition(0, code, text, lineEnd));
                        });
                        expect(result.map.sourcesContent).to.deep.equal([ code ]);
                    } else {
                        // Only when no code is moved
                        expect(removeExcluded || code.indexOf("//#:") >= 0, version + ": " + JSON.stringify(code)).equals(false);
                    }
                });
            });
        });
    });

    it("always returns a source map in the Vite dev server", () => {
        // Which would otherwise serve the module without its original code
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const transformIn = (viteConfig: any, options: IRollupPreProcOptions = {}) => {
            const plugin: any = rollupPreProc({ definitions: {}, ...options });
            plugin.configResolved(viteConfig);
            return callTransformIn("4.70.0", plugin, code, "/src/my-file.ts");
        };

        expect(transformIn({ command: "serve" }).map.sourcesContent).to.deep.equal([ code ]);
        expect(transformIn({ command: "serve" }, { sourceMap: false }).map).equals(null);
        [ { command: "build" }, {}, undefined ].forEach((viteConfig) => {
            expect(transformIn(viteConfig).map, JSON.stringify(viteConfig)).equals(null);
        });
    });

    it("does not generate a source map when sourceMap is false, returning a null map when no code was moved", () => {
        // Commenting out a line only moves its code into the comment, so a null map ("the code was not
        // moved") keeps the maps of the build correct
        const plugin = rollupPreProc({ definitions: {}, sourceMap: false });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\nconst y = 2;\n";
        expect(callTransform(plugin, code, "/src/my-file.ts")).to.deep.equal({
            code: "// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\nconst y = 2;\n",
            map: null
        });

        // Also when an already commented out line gets another label
        expect(callTransform(plugin, "// #ifdef DEBUG\n//#:(!A) const x = 1;\n// #endif\n", "/src/my-file.ts")).to.deep.equal({
            code: "// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n",
            map: null
        });
    });

    it("leaves the map out when sourceMap is false and code was moved", () => {
        // So rollup reports the source map as broken, rather than keeping a map that no longer matches
        const removed = callTransform(rollupPreProc({ definitions: {}, sourceMap: false, removeExcluded: true }), "// #ifdef DEBUG\nconst x = 1;\n// #endif\nconst y = 2;\n", "/src/my-file.ts");
        expect(removed).to.deep.equal({ code: "const y = 2;\n" });
        expect("map" in removed).equals(false);

        // A line restored from //#: (its code moves to the start of the line)
        const restored = callTransform(rollupPreProc({ definitions: { DEBUG: true }, sourceMap: false }), "// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n", "/src/my-file.ts");
        expect(restored).to.deep.equal({ code: "// #ifdef DEBUG\nconst x = 1;\n// #endif\n" });
        expect("map" in restored).equals(false);

        // With the source maps, the map is always returned
        expect(callTransform(rollupPreProc({ definitions: { DEBUG: true } }), "// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n", "/src/my-file.ts").map.mappings).not.equals("");
    });

    it("matches the patterns against the module id without its query", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        expect(callTransform(plugin, code, "/src/file.ts?t=1234").code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");
        expect(callTransform(plugin, code, "/src/file.ts?vue&type=script&lang.ts").code).contains("//#:(!DEBUG) const x = 1;");
        expect(callTransform(plugin, code, "/src/file.css?inline")).equals(null);

        // The virtual modules (whose id starts with a null character) are never processed
        expect(callTransform(plugin, code, "\0/src/file.ts?commonjs-proxy")).equals(null);
        expect(callTransform(rollupPreProc({ include: /\.ts/ }), code, "\0virtual.ts")).equals(null);
        expect(callTransform(plugin, code, "/src/file.ts?\0virtual")).equals(null);

        // The script of a Vue component is matched as the component
        const vueId = "/src/Comp.vue?vue&type=script&setup=true&lang.ts";
        expect(callTransform(plugin, code, vueId)).equals(null);
        expect(callTransform(rollupPreProc({ definitions: {}, include: [ "**/*.ts", "**/*.vue" ] }), code, vueId).code).contains("//#:(!DEBUG) const x = 1;");
    });

    it("handles empty source without errors", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const result = callTransform(plugin, "", "/src/empty.ts");
        expect(result).equals(null);
    });

    it("does not share #define values between modules", () => {
        const plugin = rollupPreProc({ definitions: {} });
        expect(callTransform(plugin, "// #define FLAG\n", "/src/a.ts")).equals(null);
        expect(callTransform(plugin, "// #ifdef FLAG\nflag();\n// #endif\n", "/src/b.ts").code).equals(
            "// #ifdef FLAG\n//#:(!FLAG) flag();\n// #endif\n");
    });
});

// ---------------------------------------------------------------------------
// renderChunk hook (bundle cleanup)
// ---------------------------------------------------------------------------

describe("rollupPreProc - renderChunk hook", () => {
    function callRenderChunk(plugin: any, code: string, fileName: string, outputOptions: any = { sourcemap: true }) {
        const chunk = { fileName };
        return (plugin.renderChunk as Function).call({}, code, chunk, outputOptions);
    }

    it("returns null by default (processBundle defaults to false)", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callRenderChunk(plugin, code, "bundle.js");
        expect(result).equals(null);
    });

    it("counts the lines of the source map of a chunk as the version of rollup does", () => {
        const plugin = rollupPreProc({ definitions: {}, processBundle: true });
        const code = "a1('\u2028');\r// #ifdef DEBUG\r//#:(!DEBUG) debug();\r// #endif\rb2(); c3();\n";
        [ "4.70.0", "5.0.2", "5.0.3", "5.2.1" ].forEach((rollupVersion) => {
            const lineEnd = getLineEnd(rollupVersion);
            const result = (plugin.renderChunk as Function).call({ meta: { rollupVersion } }, code, { fileName: "bundle.js" }, { sourcemap: true });
            expect(result.code).equals("a1('\u2028');\rb2(); c3();\n");
            expect(result.map.sourcesContent).to.deep.equal([ code ]);
            [ "a1", "b2", "c3" ].forEach((text) => {
                expect(originalPosition(result.map, findPosition(result.code, text, lineEnd)), rollupVersion + ": " + text).to.deep.equal(sourcePosition(0, code, text, lineEnd));
            });
        });
    });

    it("counts a CR and an LF that are joined in a chunk as one end of a line", () => {
        const plugin = rollupPreProc({ definitions: {}, processBundle: true });
        const code = "a1();\r// #ifdef DEBUG\n//#:(!DEBUG) debug();\r// #endif\n\nb2(); c3();\nd4();\n";
        [ "4.70.0", "5.0.2", "5.0.3", "5.2.1" ].forEach((rollupVersion) => {
            const lineEnd = getLineEnd(rollupVersion);
            const result = (plugin.renderChunk as Function).call({ meta: { rollupVersion } }, code, { fileName: "bundle.js" }, { sourcemap: true });
            expect(result.code).equals("a1();\r\nb2(); c3();\nd4();\n");
            [ "a1", "b2", "c3", "d4" ].forEach((text) => {
                expect(originalPosition(result.map, findPosition(result.code, text, lineEnd)), rollupVersion + ": " + text).to.deep.equal(sourcePosition(0, code, text, lineEnd));
            });
        });
    });

    it("removes the commented out lines and directive lines when processBundle is true", () => {
        const plugin = rollupPreProc({ definitions: {}, processBundle: true });
        const code =
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG) console.log('debug');\n" +
            "// #endif\n" +
            "const x = 1;\n";
        const result = callRenderChunk(plugin, code, "bundle.js");
        expect(result.code).equals("const x = 1;\n");
    });

    it("does not evaluate directives or restore commented out code", () => {
        // The definitions and removeExcluded only apply to the per-file pass
        const plugin = rollupPreProc({ definitions: { DEBUG: true }, processBundle: true, removeExcluded: false });
        const code =
            "// #ifdef PROD\n" +
            "prod();\n" +
            "// #endif\n" +
            "//#:(!DEBUG) debug();\n" +
            "const x = 1;\n";
        const result = callRenderChunk(plugin, code, "bundle.js");
        expect(result.code).equals("prod();\nconst x = 1;\n");
    });

    it("returns null when the chunk has no preprocessor comments", () => {
        const plugin = rollupPreProc({ processBundle: true });
        expect(callRenderChunk(plugin, "const x = 1;\n//# sourceMappingURL=bundle.js.map\n", "bundle.js")).equals(null);
    });

    it("only generates a source map for an output with source maps, unless sourceMap is false", () => {
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const plugin = rollupPreProc({ processBundle: true });
        [ true, "inline", "hidden" ].forEach((sourcemap) => {
            expect(callRenderChunk(plugin, code, "bundle.js", { sourcemap }).map.sources, String(sourcemap)).to.deep.equal([ "bundle.js" ]);
        });

        expect(callRenderChunk(plugin, code, "bundle.js", { sourcemap: false })).to.deep.equal({ code: "const x = 1;\n" });
        expect(callRenderChunk(plugin, code, "bundle.js", {})).to.deep.equal({ code: "const x = 1;\n" });
        expect(callRenderChunk(rollupPreProc({ processBundle: true, sourceMap: false }), code, "bundle.js")).to.deep.equal({ code: "const x = 1;\n" });
    });

    it("uses chunk.fileName as the source map source", () => {
        const plugin = rollupPreProc({ definitions: {}, processBundle: true });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callRenderChunk(plugin, code, "output/bundle.js");
        expect(result.map.sources).to.deep.equal([ "output/bundle.js" ]);
    });

    it("removes the first line of a module that follows other code on the same line (output.compact)", () => {
        const plugin = rollupPreProc({ processBundle: true });
        const modules = {
            "/src/a.js": { code: "const a = () => 'A';" },
            "/src/b.js": { code: "//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\nconst b = () => 'B';" },
            "/src/c.js": { code: "//#:(!X) x();\nconst c = 1;" },
            "/src/empty.js": { code: null as string },
            "/src/d.js": { code: "const d = 'not a //#ifdef X';" }
        };
        const code = "const a = () => 'A';//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\nconst b = () => 'B';//#:(!X) x();\nconst c = 1;const d = 'not a //#ifdef X';export{a};";
        const render = (outputOptions: any, chunkModules: any = modules) => (plugin.renderChunk as Function).call({}, code, { fileName: "bundle.js", modules: chunkModules }, outputOptions);

        let result = render({ compact: true, sourcemap: true });
        expect(result.code).equals("const a = () => 'A';\nconst b = () => 'B';\nconst c = 1;const d = 'not a //#ifdef X';export{a};");
        expect(result.map.sources).to.deep.equal([ "bundle.js" ]);

        // Only for an output with compact set, and for the modules found in the chunk
        expect(render({}).code).equals("const a = () => 'A';//#ifdef DEBUG\nconst b = () => 'B';//#:(!X) x();\nconst c = 1;const d = 'not a //#ifdef X';export{a};");
        expect(render({ compact: true }, { "/src/b.js": { code: "//#ifdef DEBUG\nchanged" } }).code).equals("const a = () => 'A';//#ifdef DEBUG\nconst b = () => 'B';//#:(!X) x();\nconst c = 1;const d = 'not a //#ifdef X';export{a};");
        expect(render({ compact: true }, {}).code).equals("const a = () => 'A';//#ifdef DEBUG\nconst b = () => 'B';//#:(!X) x();\nconst c = 1;const d = 'not a //#ifdef X';export{a};");
    });
});

// ---------------------------------------------------------------------------
// sourceGroup filtering
// ---------------------------------------------------------------------------

describe("rollupPreProc - sourceGroup", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
    let root: string;

    function callTransform(plugin: any, id: string) {
        return (plugin.transform as Function).call({}, code, id);
    }

    beforeEach(() => {
        root = createTempDir("rpp-sg-");
        fs.mkdirSync(path.join(root, ".git"));
    });

    afterEach(() => {
        removeTempDir(root);
    });

    function createContext() {
        const warnings: string[] = [];
        return {
            warnings,
            warn: (warning: string) => {
                warnings.push(warning);
            }
        };
    }

    it("only processes files inside the group's folders", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });

        expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(root, "lib/src/nested/b.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(root, "other/c.ts"))).equals(null);
        // A sibling folder sharing the same name prefix is not part of the group
        expect(callTransform(plugin, path.join(root, "lib/src2/d.ts"))).equals(null);
    });

    it("supports multiple folders in a group", () => {
        writeConfig(root, { repoRoot: ".", groups: { all: [ "./lib/src", "./tools" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "all" });

        expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(root, "tools/b.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(root, "test/c.ts"))).equals(null);
    });

    it("still applies the include / exclude filters", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", exclude: [ "**/*.test.ts" ] });

        expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(root, "lib/src/a.test.ts"))).equals(null);
    });

    it("resolves the group folders relative to the config's repoRoot (from cwd) when cwd is not in a git repo", function () {
        fs.rmdirSync(path.join(root, ".git"));
        if (findGitRoot(root)) {
            // The system temp folder is inside a git repo
            this.skip();
        }

        const pkgDir = path.join(root, "packages/pkg");
        fs.mkdirSync(pkgDir, { recursive: true });
        writeConfig(pkgDir, { repoRoot: "../..", groups: { src: [ "./shared/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: pkgDir, sourceGroup: "src" });

        expect(callTransform(plugin, path.join(root, "shared/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(pkgDir, "shared/src/a.ts"))).equals(null);
    });

    it("uses the git repo root when the config has no repoRoot", () => {
        const pkgDir = path.join(root, "packages/pkg");
        fs.mkdirSync(pkgDir, { recursive: true });
        writeConfig(pkgDir, { groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: pkgDir, sourceGroup: "src" });

        expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(pkgDir, "lib/src/a.ts"))).equals(null);
    });

    it("uses the git repo root before the config's repoRoot, as the CLI does", () => {
        const pkgDir = path.join(root, "packages/pkg");
        fs.mkdirSync(pkgDir, { recursive: true });
        writeConfig(pkgDir, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: pkgDir, sourceGroup: "src" });

        expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(pkgDir, "lib/src/a.ts"))).equals(null);
    });

    it("appends the folders to the repo root, as the CLI does, so a leading slash does not make them absolute", () => {
        writeConfig(root, { groups: { src: [ "/lib/src", "/tools" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });

        expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(root, "tools/b.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(root, "other/c.ts"))).equals(null);
    });

    it("warns about the group folders that do not exist", () => {
        fs.mkdirSync(path.join(root, "lib/src"), { recursive: true });
        writeConfig(root, { groups: { src: [ "./lib/src", "./missing", "*/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });
        const ctx = createContext();

        (plugin.buildStart as Function).call(ctx, {});
        expect(ctx.warnings).to.deep.equal([
            `Folder "./missing" of source group "src" was not found: ${path.join(root, "missing")}`,
            `Folder "*/src" of source group "src" was not found: ${path.join(root, "*/src")}`
        ]);

        // Only reported once per build
        (plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts"));
        expect(ctx.warnings.length).equals(2);

        // And again for the next build (watch mode)
        (plugin.buildStart as Function).call(ctx, {});
        (plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts"));
        expect(ctx.warnings.length).equals(4);
        expect(ctx.warnings[2]).contains("Folder \"./missing\" of source group \"src\" was not found");
    });

    it("warns about the definition groups that are not in the config file", () => {
        writeConfig(root, { default: { definition: "prod,missing" }, groups: { src: [ "./lib/src" ] }, definitions: { prod: { A: 1 } } });
        fs.mkdirSync(path.join(root, "lib/src"), { recursive: true });
        const cfgPath = path.join(root, "preproc.json");
        let ctx = createContext();
        (rollupPreProc({ configFile: "preproc.json", cwd: root }).buildStart as Function).call(ctx, {});
        expect(ctx.warnings).to.deep.equal([ `Definition group "missing" was not found in the definitions of config file: ${cfgPath}` ]);

        ctx = createContext();
        (rollupPreProc({ configFile: "preproc.json", cwd: root, definitionGroups: [ "prod", "nope", "constructor" ] }).buildStart as Function).call(ctx, {});
        expect(ctx.warnings).to.deep.equal([
            `Definition group "nope" was not found in the definitions of config file: ${cfgPath}`,
            `Definition group "constructor" was not found in the definitions of config file: ${cfgPath}`
        ]);

        // Without a definition group that is missing
        ctx = createContext();
        (rollupPreProc({ configFile: "preproc.json", cwd: root, definitionGroups: "prod" }).buildStart as Function).call(ctx, {});
        expect(ctx.warnings).to.deep.equal([]);
    });

    it("throws an error for a config file that is not an object", () => {
        [ "[]", "null", "5" ].forEach((text) => {
            writeConfig(root, text);
            const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root });
            expect(() => (plugin.buildStart as Function).call(createContext(), {}), text).throws("[rollup-pre-proc] The config file is not an object: " + path.join(root, "preproc.json"));
        });
    });

    it("throws an error for a repoRoot that is not a string, only when it is used", function () {
        writeConfig(root, { repoRoot: 5, groups: { src: [ "./lib/src" ] } });

        // Not used, as cwd is in a git repo
        expect(resolveConfig({ configFile: "preproc.json", cwd: root, sourceGroup: "src" }).groupFolders).to.deep.equal([ path.join(root, "lib/src") ]);

        // Used, outside a git repo
        const outside = createTempDir("rpp-norepo-");
        try {
            if (findGitRoot(outside)) {
                this.skip();
            }

            writeConfig(outside, { repoRoot: 5, groups: { src: [ "./lib/src" ] } });
            expect(() => resolveConfig({ configFile: "preproc.json", cwd: outside, sourceGroup: "src" })).throws(
                "[rollup-pre-proc] The repoRoot of config file is not a string: " + path.join(outside, "preproc.json"));
        } finally {
            removeTempDir(outside);
        }
    });

    it("does not process a module whose id is not an absolute path, such as a virtual module", () => {
        fs.mkdirSync(path.join(root, "src"), { recursive: true });
        writeConfig(root, { groups: { src: [ "./" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", include: /\.ts$/ });
        (plugin.buildStart as Function).call(createContext(), {});

        const cwd = process.cwd();
        process.chdir(root);
        try {
            expect(callTransform(plugin, path.join(root, "src/a.ts")) !== null).equals(true);
            expect(callTransform(plugin, "src/a.ts")).equals(null);
            expect(callTransform(plugin, "virtual:a.ts")).equals(null);
            expect(callTransform(plugin, "a.ts")).equals(null);
            expect(isInSourceGroup("src/a.ts", resolveConfig({ configFile: "preproc.json", cwd: root, sourceGroup: "src" }))).equals(false);
        } finally {
            process.chdir(cwd);
        }
    });

    it("throws when the group is not an array of folder names", () => {
        [ "./lib/src", null, { folder: "./lib/src" }, [ "./lib/src", 1 ] ].forEach((group) => {
            writeConfig(root, { groups: { src: group } });
            const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });
            expect(() => (plugin.buildStart as Function).call(createContext(), {}), JSON.stringify(group)).throws("Source group \"src\" must be an array of folder names");
        });
    });

    it("matches the modules and folders reached through a symbolic link or junction", function () {
        // The temp folder may itself be reached through a link (such as /var on macOS)
        root = fs.realpathSync.native(root);
        fs.mkdirSync(path.join(root, "lib/src"), { recursive: true });
        fs.mkdirSync(path.join(root, "other"));
        fs.mkdirSync(path.join(root, "vendorreal"));
        fs.writeFileSync(path.join(root, "lib/src/a.ts"), code);
        fs.writeFileSync(path.join(root, "other/b.ts"), code);
        fs.writeFileSync(path.join(root, "vendorreal/e.ts"), code);
        writeConfig(root, { groups: { src: [ "./lib/src" ] } });

        const linkRoot = root + "-link";
        const linkRoot2 = root + "-link2";
        const vendorLink = path.join(root, "lib/src/vendor");
        try {
            // A junction on Windows (no special permission needed), a symbolic link elsewhere
            fs.symlinkSync(root, linkRoot, "junction");
            fs.symlinkSync(root, linkRoot2, "junction");
            fs.symlinkSync(path.join(root, "vendorreal"), vendorLink, "junction");
        } catch (e) {
            removeLink(linkRoot);
            removeLink(linkRoot2);
            this.skip();
        }

        try {
            // cwd through the link, the modules by their real path (as rollup resolves symbolic links)
            let options: IRollupPreProcOptions = { configFile: "preproc.json", cwd: linkRoot, sourceGroup: "src" };
            let plugin = rollupPreProc(options);
            expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
            expect(callTransform(plugin, path.join(linkRoot, "lib/src/a.ts")) !== null).equals(true);
            expect(callTransform(plugin, path.join(root, "other/b.ts"))).equals(null);

            // A module that is not on disk (such as a virtual module), through the same link or another one
            expect(callTransform(plugin, path.join(linkRoot, "lib/src/virtual.ts")) !== null).equals(true);
            expect(callTransform(plugin, path.join(linkRoot2, "lib/src/virtual.ts")) !== null).equals(true);

            // cwd through one link, the module through another link to the same folder
            expect(callTransform(plugin, path.join(linkRoot2, "lib/src/a.ts")) !== null).equals(true);
            expect(callTransform(plugin, path.join(linkRoot2, "other/b.ts"))).equals(null);

            // A module inside the group's real folder that is itself reached through a link
            expect(callTransform(plugin, path.join(root, "lib/src/vendor/e.ts")) !== null).equals(true);

            // A query string is ignored when comparing the real paths
            expect(isInSourceGroup(path.join(root, "lib/src/a.ts") + "?commonjs-proxy", resolveConfig(options))).equals(true);
            expect(isInSourceGroup(path.join(root, "other/b.ts") + "?commonjs-proxy", resolveConfig(options))).equals(false);

            // cwd by its real path, the modules through the link (as with preserveSymlinks)
            options = { configFile: "preproc.json", cwd: root, sourceGroup: "src" };
            plugin = rollupPreProc(options);
            expect(callTransform(plugin, path.join(linkRoot, "lib/src/a.ts")) !== null).equals(true);
            expect(callTransform(plugin, path.join(linkRoot, "other/b.ts"))).equals(null);
            expect(callTransform(plugin, path.join(linkRoot, "lib/src/virtual.ts")) !== null).equals(true);
            expect(isInSourceGroup(path.join(linkRoot, "lib/src/a.ts") + "?commonjs-proxy", resolveConfig(options))).equals(true);

            // A module reached through a link inside the group to a folder outside the group is
            // matched whichever way the group folder is reached, and not by its real path
            [ root, linkRoot ].forEach((cwd) => {
                options = { configFile: "preproc.json", cwd, sourceGroup: "src" };
                plugin = rollupPreProc(options);
                [ root, linkRoot, linkRoot2 ].forEach((base) => {
                    expect(callTransform(plugin, path.join(base, "lib/src/vendor/e.ts")) !== null, cwd + " " + base).equals(true);
                    expect(callTransform(plugin, path.join(base, "vendorreal/e.ts")), cwd + " " + base).equals(null);
                });
            });

            // A query string that would resolve into the group when it is part of the path
            const config = resolveConfig(options);
            expect(isInSourceGroup(path.join(root, "other/b.ts") + "?x=/../../lib/src/a.ts", config)).equals(false);
            expect(isInSourceGroup(path.join(linkRoot2, "other/b.ts") + "?x=/../../lib/src/a.ts", config)).equals(false);

            // The real paths are kept for the build: still matched after the link is removed, until
            // the next build resolves them again
            const virtualId = path.join(linkRoot2, "lib/src/virtual.ts");
            expect(isInSourceGroup(virtualId, config)).equals(true);
            expect(isInSourceGroup(path.join(linkRoot2, "vendorreal/e.ts"), config)).equals(false);
            removeLink(linkRoot2);
            expect(isInSourceGroup(virtualId, config)).equals(true);
            expect(isInSourceGroup(virtualId, resolveConfig(options))).equals(false);
        } finally {
            removeLink(vendorLink);
            removeLink(linkRoot);
            removeLink(linkRoot2);
        }
    });

    it("matches a module that is itself a link into the group", function () {
        root = fs.realpathSync.native(root);

        // Folders with the name of a module, as a link to a file needs a permission on Windows
        fs.mkdirSync(path.join(root, "lib/src/a.ts"), { recursive: true });
        fs.mkdirSync(path.join(root, "c.ts"));
        fs.mkdirSync(path.join(root, "other/b.ts"), { recursive: true });
        writeConfig(root, { groups: { src: [ "./lib/src" ] } });
        const links = [ "other/a.ts", "other/c.ts" ].map((name) => path.join(root, name));
        try {
            fs.symlinkSync(path.join(root, "lib/src/a.ts"), links[0], "junction");
            fs.symlinkSync(path.join(root, "c.ts"), links[1], "junction");
        } catch (e) {
            links.forEach(removeLink);
            this.skip();
        }

        try {
            // Rollup resolves such a link, unless preserveSymlinks is set
            const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });
            expect(callTransform(plugin, path.join(root, "other/b.ts"))).equals(null);
            expect(callTransform(plugin, links[0]) !== null).equals(true);
            expect(callTransform(plugin, links[1])).equals(null);
        } finally {
            links.forEach(removeLink);
        }
    });

    it("lists a folder outside the group once, rather than resolving each of its modules", () => {
        root = fs.realpathSync.native(root);
        fs.mkdirSync(path.join(root, "lib/src"), { recursive: true });
        fs.mkdirSync(path.join(root, "other"));
        const ids: string[] = [];
        for (let lp = 0; lp < 20; lp++) {
            ids.push(path.join(root, "other/m" + lp + ".ts"));
            fs.writeFileSync(ids[lp], code);
        }

        writeConfig(root, { groups: { src: [ "./lib/src" ] } });
        const config = resolveConfig({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });
        const realpath: any = fs.realpathSync;
        const orgNative = realpath.native;
        const resolved: string[] = [];
        realpath.native = (name: string) => {
            resolved.push(name);
            return orgNative(name);
        };

        try {
            ids.forEach((id) => expect(isInSourceGroup(id, config), id).equals(false));
            expect(resolved).to.deep.equal([ path.join(root, "other") ]);

            // A file that was created after the folder was listed is resolved itself
            const created = path.join(root, "other/created.ts");
            fs.writeFileSync(created, code);
            expect(isInSourceGroup(created, config)).equals(false);
            expect(resolved).to.deep.equal([ path.join(root, "other"), created ]);

            // Also one with the name of a property of every object
            const named = path.join(root, "other/constructor");
            expect(isInSourceGroup(named, config)).equals(false);
            expect(resolved[2]).equals(named);
        } finally {
            realpath.native = orgNative;
        }
    });

    it("matches a group folder that does not exist when the build starts, through a link", function () {
        root = fs.realpathSync.native(root);
        fs.mkdirSync(path.join(root, "lib"));
        writeConfig(root, { groups: { gen: [ "./lib/gen", "./lib/a/b/c" ] } });

        const linkRoot = root + "-link";
        try {
            fs.symlinkSync(root, linkRoot, "junction");
        } catch (e) {
            this.skip();
        }

        try {
            [ root, linkRoot ].forEach((cwd) => {
                const config = resolveConfig({ configFile: "preproc.json", cwd, sourceGroup: "gen" });
                expect(config.warnings.length, cwd).equals(2);
                expect(config.warnings[0], cwd).contains("Folder \"./lib/gen\" of source group \"gen\" was not found: ");
                expect(config.warnings[1], cwd).contains("Folder \"./lib/a/b/c\" of source group \"gen\" was not found: ");

                [ root, linkRoot ].forEach((base) => {
                    expect(isInSourceGroup(path.join(base, "lib/gen/v.ts"), config), cwd + " " + base).equals(true);
                    expect(isInSourceGroup(path.join(base, "lib/gen/sub/v.ts"), config), cwd + " " + base).equals(true);
                    expect(isInSourceGroup(path.join(base, "lib/a/b/c/v.ts"), config), cwd + " " + base).equals(true);
                    expect(isInSourceGroup(path.join(base, "lib/a/b/v.ts"), config), cwd + " " + base).equals(false);
                    expect(isInSourceGroup(path.join(base, "lib/a/c/b/v.ts"), config), cwd + " " + base).equals(false);
                    expect(isInSourceGroup(path.join(base, "lib/other/v.ts"), config), cwd + " " + base).equals(false);
                    expect(isInSourceGroup(path.join(base, "lib/v.ts/gen"), config), cwd + " " + base).equals(false);
                });
            });
        } finally {
            removeLink(linkRoot);
        }
    });

    it("matches a group folder that is created as a link during the build, or whose link target is created", function () {
        root = fs.realpathSync.native(root);
        fs.mkdirSync(path.join(root, "lib"));
        fs.mkdirSync(path.join(root, "out/gen"), { recursive: true });
        writeConfig(root, { groups: { gen: [ "./lib/gen", "./lib/gen2" ] } });

        const genLink = path.join(root, "lib/gen");
        const gen2Link = path.join(root, "lib/gen2");
        try {
            // A link to a folder that does not exist yet
            fs.symlinkSync(path.join(root, "out/gen2"), gen2Link, "junction");
        } catch (e) {
            this.skip();
        }

        try {
            const config = resolveConfig({ configFile: "preproc.json", cwd: root, sourceGroup: "gen" });
            expect(config.warnings.length).equals(2);
            expect(isInSourceGroup(path.join(root, "out/gen/a.ts"), config)).equals(false);
            const hasRealFolder = (folder: string) => config.groupRealFolders.indexOf(path.join(root, folder)) >= 0;
            expect(config.unresolvedFolders.length).equals(2);
            expect(hasRealFolder("out/gen")).equals(false);

            // The group folder is created as a link, and rollup gives the real path of the modules;
            // the first module of the folder (which finds the folder) matches
            fs.symlinkSync(path.join(root, "out/gen"), genLink, "junction");
            expect(isInSourceGroup(path.join(root, "out/gen/a.ts"), config)).equals(true);
            expect(config.unresolvedFolders).to.deep.equal([ gen2Link ]);
            expect(hasRealFolder("out/gen")).equals(true);
            expect(isInSourceGroup(path.join(root, "out/gen/sub/a.ts"), config)).equals(true);
            expect(isInSourceGroup(path.join(root, "out/a.ts"), config)).equals(false);

            // The target of the other link is created; a module outside the group, which finds the
            // folder, does not match
            expect(isInSourceGroup(path.join(root, "out/gen2/a.ts"), config)).equals(false);
            expect(hasRealFolder("out/gen2")).equals(false);
            fs.mkdirSync(path.join(root, "out/gen2"));
            expect(isInSourceGroup(path.join(root, "out/a.ts"), config)).equals(false);
            expect(config.unresolvedFolders.length).equals(0);
            expect(hasRealFolder("out/gen2")).equals(true);
            expect(isInSourceGroup(path.join(root, "out/gen2/a.ts"), config)).equals(true);
            expect(isInSourceGroup(path.join(root, "out/gen/a.ts"), config)).equals(true);
        } finally {
            removeLink(genLink);
            removeLink(gen2Link);
        }
    });

    it("looks for the git repo root at most 11 folders up, as the CLI does", () => {
        const parts = [ "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k" ];
        const dir11 = path.join.apply(path, [ root ].concat(parts));
        const dir12 = path.join(dir11, "l");
        fs.mkdirSync(dir12, { recursive: true });

        expect(path.resolve(preProc.findRepoRoot(root, true))).equals(root);
        expect(path.resolve(preProc.findRepoRoot(dir11, true))).equals(root);
        expect(preProc.findRepoRoot(dir12, true)).equals(null);

        // So the config's repoRoot is used, as by the CLI
        writeConfig(dir12, { repoRoot: "../..", groups: { src: [ "./src" ] } });
        const config = resolveConfig({ configFile: "preproc.json", cwd: dir12, sourceGroup: "src" });
        expect(config.groupFolders).to.deep.equal([ path.join(dir12, "../../src") ]);
    });

    it("processes all files when sourceGroup is not set (no fallback to default.group)", () => {
        writeConfig(root, { repoRoot: ".", default: { group: "src" }, groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root });

        expect(callTransform(plugin, path.join(root, "other/c.ts")) !== null).equals(true);
    });

    it("throws when sourceGroup is set without a configFile", () => {
        const plugin = rollupPreProc({ sourceGroup: "src" });

        expect(() => callTransform(plugin, path.join(root, "lib/src/a.ts"))).throws("The sourceGroup option (\"src\") requires a configFile");
    });

    it("throws when definitionGroups is set without a configFile, when the build starts", () => {
        const plugin = rollupPreProc({ definitionGroups: "debug", definitions: { A: true } });

        expect(() => (plugin.buildStart as Function).call(createContext(), {})).throws("The definitionGroups option (\"debug\") requires a configFile");
    });

    it("reports a sourceGroup that contains none of the modules of the build when the build ends", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        fs.mkdirSync(path.join(root, "lib/src"), { recursive: true });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });
        const message = "No module of the build is in source group \"src\", so no module was processed: the modules must be loaded from its folders (" +
            path.join(root, "lib/src") + ")";

        const filteredMessage = "No module of the build was processed for source group \"src\": the modules of its folders (" +
            path.join(root, "lib/src") + ") do not match the include / exclude patterns";

        // Such as the JavaScript that tsc wrote to another folder
        let ctx = createContext();
        (plugin.buildStart as Function).call(ctx, {});
        (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
        (plugin.moduleParsed as Function).call(ctx, { id: "\0virtual" });
        (plugin.buildEnd as Function).call(ctx);
        expect(ctx.warnings).to.deep.equal([ message ]);

        // Also in each build of a tool that only calls the options hook before the first one
        (plugin.options as any).handler.call({}, {});
        [ "lib/src/a.ts", "out/a.js", "lib/src/a.ts", "out/a.js" ].forEach((name) => {
            ctx = createContext();
            (plugin.buildStart as Function).call(ctx, {});
            (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, name) });
            (plugin.buildEnd as Function).call(ctx);
            expect(ctx.warnings).to.deep.equal(name === "out/a.js" ? [ message ] : []);
        });

        // A module of the group that the default include does not match, such as a JSON module
        ctx = createContext();
        (plugin.buildStart as Function).call(ctx, {});
        (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
        (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, "lib/src/a.json") });
        (plugin.buildEnd as Function).call(ctx);
        expect(ctx.warnings).to.deep.equal([ filteredMessage ]);

        // Not when a module of the group is parsed (also one that rollup restored from its cache, which is not
        // transformed again), or transformed (the Vite dev server does not call moduleParsed)
        ctx = createContext();
        (plugin.buildStart as Function).call(ctx, {});
        (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
        (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, "lib/src/a.ts") });
        (plugin.buildEnd as Function).call(ctx);
        expect(ctx.warnings).to.deep.equal([]);

        (plugin.buildStart as Function).call(ctx, {});
        (plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts"));
        (plugin.buildEnd as Function).call(ctx);
        expect(ctx.warnings).to.deep.equal([]);

        // Each build is checked, but not one that failed
        (plugin.buildStart as Function).call(ctx, {});
        (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
        (plugin.buildEnd as Function).call(ctx);
        (plugin.buildStart as Function).call(ctx, {});
        (plugin.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
        (plugin.buildEnd as Function).call(ctx, new Error("failed"));
        expect(ctx.warnings).to.deep.equal([ message ]);

        // Nor when no module was parsed, as in the Vite dev server, where a module of the group may not be
        // requested before it is closed (also after a build with modules)
        ctx = createContext();
        (plugin.buildStart as Function).call(ctx, {});
        (plugin.transform as Function).call(ctx, code, path.join(root, "other/a.ts"));
        (plugin.buildEnd as Function).call(ctx);
        expect(ctx.warnings).to.deep.equal([]);

        // When the modules of the group do not match the include / exclude patterns (such as a pattern
        // whose case differs), which the warning tells
        [ { include: "lib/SRC/**" }, { exclude: "**/lib/src/**" } ].forEach((filters) => {
            const filtered = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", ...filters });
            ctx = createContext();
            (filtered.buildStart as Function).call(ctx, {});
            (filtered.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
            (filtered.moduleParsed as Function).call(ctx, { id: path.join(root, "lib/src/a.ts") });
            (filtered.buildEnd as Function).call(ctx);
            expect(ctx.warnings, JSON.stringify(filters)).to.deep.equal([ filteredMessage ]);

            // But not in the next build, in which no module of the group is loaded, also after a build
            // that did not end (so buildEnd was not called)
            (filtered.buildStart as Function).call(createContext(), {});
            (filtered.moduleParsed as Function).call(createContext(), { id: path.join(root, "lib/src/a.ts") });
            ctx = createContext();
            (filtered.buildStart as Function).call(ctx, {});
            (filtered.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
            (filtered.buildEnd as Function).call(ctx);
            expect(ctx.warnings, JSON.stringify(filters)).to.deep.equal([ message ]);
        });

        // Nor without a sourceGroup, or with processFiles: false
        [ rollupPreProc({ configFile: "preproc.json", cwd: root }), rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", processFiles: false }) ].forEach((other) => {
            ctx = createContext();
            (other.buildStart as Function).call(ctx, {});
            (other.moduleParsed as Function).call(ctx, { id: path.join(root, "out/a.js") });
            (other.buildEnd as Function).call(ctx);
            expect(ctx.warnings).to.deep.equal([]);
        });
    });

    it("throws when the sourceGroup is not defined in the config file", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "missing" });

        expect(() => callTransform(plugin, path.join(root, "lib/src/a.ts"))).throws("Source group \"missing\" was not found in the groups of config file");
    });

    it("does not limit the bundle cleanup (renderChunk)", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", processBundle: true });

        const result = (plugin.renderChunk as Function).call({}, code, { fileName: "bundle.js" }, {});
        expect(result.code).equals("const x = 1;\n");
    });
});

// ---------------------------------------------------------------------------
// Modules restored from rollup's cache
// ---------------------------------------------------------------------------

describe("rollupPreProc - cached modules", () => {
    const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";

    /**
     * Returns a plugin context whose getModuleInfo returns the info (with the meta-data) of each module.
     */
    function createContext() {
        const infos: { [id: string]: { id: string, meta: { [name: string]: any } } } = {};
        return {
            infos,
            getModuleInfo: (id: string) => infos[id] || (infos[id] = { id, meta: {} })
        };
    }

    /**
     * Transforms the modules in a build with the options (and rollup's input options), and returns the
     * meta-data that rollup keeps in its cache for each of them.
     */
    function buildMeta(options: IRollupPreProcOptions, ids: string[], inputOptions: { jsx?: unknown } = {}): { [id: string]: { [name: string]: any } } {
        const plugin = rollupPreProc(options);
        const ctx = createContext();
        (plugin.buildStart as Function).call(ctx, inputOptions);
        const metas: { [id: string]: { [name: string]: any } } = {};
        ids.forEach((id) => {
            (plugin.transform as Function).call(ctx, code, id);
            metas[id] = JSON.parse(JSON.stringify(ctx.getModuleInfo(id).meta));
        });

        return metas;
    }

    /**
     * Returns what the plugin answers in a build with the options (and rollup's input options), for a
     * module restored from the cache with the meta-data.
     */
    function shouldTransform(options: IRollupPreProcOptions, id: string, meta: { [name: string]: any }, inputOptions: { jsx?: unknown } = {}): boolean | null {
        const plugin = rollupPreProc(options);
        (plugin.buildStart as Function).call({}, inputOptions);
        return (plugin.shouldTransformCachedModule as any).handler.call({}, { id, meta, code });
    }

    /**
     * Transforms the modules in a build with a rollup-pre-proc plugin for each of the options (in that
     * order, after another plugin), and returns the meta-data that rollup keeps in its cache for each
     * module.
     */
    function buildMetas(optionsList: IRollupPreProcOptions[], ids: string[]): { [id: string]: { [name: string]: any } } {
        const plugins = optionsList.map((options) => rollupPreProc(options));
        const ctx = createContext();
        plugins.forEach((plugin) => (plugin.buildStart as Function).call(ctx, { plugins: [ { name: "other" } ].concat(plugins) }));
        const metas: { [id: string]: { [name: string]: any } } = {};
        ids.forEach((id) => {
            plugins.reduce((current, plugin) => {
                const result = (plugin.transform as Function).call(ctx, current, id);
                return result ? result.code : current;
            }, code);
            metas[id] = JSON.parse(JSON.stringify(ctx.getModuleInfo(id).meta));
        });

        return metas;
    }

    /**
     * Returns what each rollup-pre-proc plugin (one for each of the options) answers in a build, for a
     * module restored from the cache with the meta-data.
     */
    function shouldTransformAll(optionsList: IRollupPreProcOptions[], id: string, meta: { [name: string]: any }): Array<boolean | null> {
        const plugins = optionsList.map((options) => rollupPreProc(options));
        plugins.forEach((plugin) => (plugin.buildStart as Function).call({}, { plugins: [ { name: "other" } ].concat(plugins) }));
        return plugins.map((plugin) => (plugin.shouldTransformCachedModule as any).handler.call({}, { id, meta, code }));
    }

    it("asks for a cached module before the other plugins", () => {
        // As the first plugin that answers other than null (such as @rollup/plugin-commonjs, which
        // answers false) decides for all of them
        const hook: any = rollupPreProc({}).shouldTransformCachedModule;
        expect(hook.order).equals("pre");
        expect(typeof hook.handler).equals("function");
    });

    it("keeps the definitions in the meta-data of each module that it processes", () => {
        const metas = buildMeta({ definitions: { DEBUG: true } }, [ "/src/a.ts", "/node_modules/b/b.js" ]);
        expect(Object.keys(metas["/src/a.ts"])).to.deep.equal([ "rollup-pre-proc" ]);
        expect(metas["/node_modules/b/b.js"]).to.deep.equal({});

        // Without a context that has getModuleInfo
        expect((rollupPreProc({ definitions: {} }).transform as Function).call({}, code, "/src/a.ts").code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");
    });

    it("transforms a module whose meta-data cannot be changed", () => {
        // The Vite dev server returns a frozen object for a module without meta-data
        const meta = Object.freeze({});
        const ctx = { getModuleInfo: (id: string) => ({ id, meta }) };
        const result = (rollupPreProc({ definitions: {} }).transform as Function).call(ctx, code, "/src/a.ts");
        expect(result.code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");
        expect(meta).to.deep.equal({});
    });

    it("transforms a cached module again when the build processes it with other definitions", () => {
        const metas = buildMeta({ definitions: { DEBUG: true } }, [ "/src/a.ts", "/node_modules/b/b.js" ]);

        // The same definitions: rollup uses the cached module, unless another plugin asks for it
        expect(shouldTransform({ definitions: { DEBUG: true } }, "/src/a.ts", metas["/src/a.ts"])).equals(null);
        expect(shouldTransform({ definitions: { DEBUG: true }, processBundle: true }, "/src/a.ts", metas["/src/a.ts"])).equals(null);

        // Other definitions, removeExcluded or sourceMap
        expect(shouldTransform({ definitions: {} }, "/src/a.ts", metas["/src/a.ts"])).equals(true);
        expect(shouldTransform({ definitions: { DEBUG: 1 } }, "/src/a.ts", metas["/src/a.ts"])).equals(true);
        expect(shouldTransform({ definitions: { DEBUG: true, B: true } }, "/src/a.ts", metas["/src/a.ts"])).equals(true);
        expect(shouldTransform({ definitions: { DEBUG: true }, removeExcluded: true }, "/src/a.ts", metas["/src/a.ts"])).equals(true);
        expect(shouldTransform({ definitions: { DEBUG: true }, sourceMap: false }, "/src/a.ts", metas["/src/a.ts"])).equals(true);

        // A module that is no longer processed, or that is now processed
        expect(shouldTransform({ definitions: { DEBUG: true }, include: "**/*.js" }, "/src/a.ts", metas["/src/a.ts"])).equals(true);
        expect(shouldTransform({ definitions: { DEBUG: true }, processFiles: false }, "/src/a.ts", metas["/src/a.ts"])).equals(true);
        expect(shouldTransform({ definitions: { DEBUG: true } }, "/node_modules/b/b.js", metas["/node_modules/b/b.js"])).equals(null);
        expect(shouldTransform({ definitions: { DEBUG: true }, exclude: [] }, "/node_modules/b/b.js", metas["/node_modules/b/b.js"])).equals(true);

        // A module cached by a build without the plugin
        expect(shouldTransform({ definitions: { DEBUG: true } }, "/src/a.ts", {})).equals(true);
        expect(shouldTransform({ definitions: { DEBUG: true } }, "/src/a.ts", undefined)).equals(true);
    });

    it("transforms a cached module again when the build has another jsx option", () => {
        // Rollup's jsx option changes the source map of a module that is not a .jsx or .tsx module (see
        // transformCode)
        const options: IRollupPreProcOptions = { definitions: { DEBUG: true } };
        const plain = buildMeta(options, [ "/src/a.js" ])["/src/a.js"];
        const jsx = buildMeta(options, [ "/src/a.js" ], { jsx: "preserve" })["/src/a.js"];
        expect(jsx).not.to.deep.equal(plain);
        expect(buildMeta(options, [ "/src/a.js" ], { jsx: { mode: "preserve" } })["/src/a.js"]).to.deep.equal(jsx);
        expect(buildMeta(options, [ "/src/a.js" ], { jsx: false })["/src/a.js"]).to.deep.equal(plain);

        expect(shouldTransform(options, "/src/a.js", plain)).equals(null);
        expect(shouldTransform(options, "/src/a.js", plain, { jsx: "preserve" })).equals(true);
        expect(shouldTransform(options, "/src/a.js", jsx, { jsx: "preserve" })).equals(null);
        expect(shouldTransform(options, "/src/a.js", jsx)).equals(true);
        expect(shouldTransform(options, "/src/a.js", jsx, { jsx: false })).equals(true);

        // Also for a module that is transformed after the options hook, but before the buildStart hook
        // (such as one that an earlier plugin loads in its buildStart hook), and in each build of a plugin
        const plugin = rollupPreProc(options);
        const ctx = createContext();
        const transformIn = (rawOptions: { jsx?: unknown }) => {
            (plugin.options as any).handler.call({}, rawOptions);
            (plugin.transform as Function).call(ctx, code, "/src/a.js");
            return JSON.parse(JSON.stringify(ctx.getModuleInfo("/src/a.js").meta));
        };
        expect(transformIn({ jsx: "preserve" })).to.deep.equal(jsx);
        expect(transformIn({})).to.deep.equal(plain);
        expect(transformIn({ jsx: "preserve" })).to.deep.equal(jsx);
    });

    it("transforms a cached module whose code it changed again when rollup-plugin-typescript2 is listed after it", () => {
        // As rollup-plugin-typescript2 reads the modules that are not transformed again from disk
        const rpt2 = { name: "rpt2" };
        const other = { name: "other" };
        const plugin = rollupPreProc({ definitions: {} });
        const isTransformed = (thePlugin: any, before: any[], after: any[], meta: object): boolean | null => {
            (thePlugin.buildStart as Function).call({}, { plugins: [ ...before, thePlugin, ...after ] });
            return thePlugin.shouldTransformCachedModule.handler.call({}, { id: "/src/a.ts", meta, code });
        };

        const changed = buildMeta({ definitions: {} }, [ "/src/a.ts" ])["/src/a.ts"];
        expect(isTransformed(plugin, [], [ rpt2 ], changed)).equals(true);
        expect(isTransformed(plugin, [ null, other ], [ false, other, rpt2 ], changed)).equals(true);

        // Not in a build without it, or when it is listed first (it then gets the code of the file on disk),
        // also not when an earlier build of the plugin had it
        expect(isTransformed(plugin, [], [], changed)).equals(null);
        expect(isTransformed(plugin, [ other ], [ other ], changed)).equals(null);
        expect(isTransformed(plugin, [ rpt2 ], [ other ], changed)).equals(null);
        expect(isTransformed(plugin, [], [ rpt2 ], changed)).equals(true);

        // Not for a module whose code is the same as on disk, or that is not processed
        const included = buildMeta({ definitions: { DEBUG: true } }, [ "/src/a.ts" ])["/src/a.ts"];
        expect(isTransformed(rollupPreProc({ definitions: { DEBUG: true } }), [], [ rpt2 ], included)).equals(null);
        expect(isTransformed(rollupPreProc({ definitions: {}, include: "**/*.js" }), [], [ rpt2 ], {})).equals(null);
    });

    it("always transforms a cached module again when the definitions cannot be written as text", () => {
        // Two functions with the same text may return different values
        const createDefs = (mode: string) => ({ isMode: (value: string) => value === mode });
        const defs: any = { DEBUG: true };
        defs.self = defs;
        [ [ defs, defs ], [ createDefs("a"), createDefs("b") ] ].forEach((values) => {
            const metas = buildMeta({ definitions: values[0] }, [ "/src/a.ts" ]);
            expect(shouldTransform({ definitions: values[1] }, "/src/a.ts", metas["/src/a.ts"])).equals(true);
        });
    });

    it("does not keep the values of the definitions in the meta-data", () => {
        const defs: { [name: string]: any } = {};
        for (let lp = 0; lp < 100; lp++) {
            defs["SOME_NAME_" + lp] = "some-value";
        }

        const meta = JSON.stringify(buildMeta({ definitions: defs }, [ "/src/a.ts" ])["/src/a.ts"]);
        expect(meta.indexOf("some-value")).equals(-1);
        expect(meta.indexOf("SOME_NAME")).equals(-1);
        expect(meta.length).is.lessThan(120);
        expect(/^[0-9a-f]{64}$/.test(getTransformKey({ defs }, false))).equals(true);
    });

    it("keys the definitions with the values that JSON leaves out or writes as another value", () => {
        const key = (defs: { [name: string]: any }, removeExcluded = false, sourceMap = true, jsx = false) => getTransformKey({ defs }, removeExcluded, sourceMap, jsx);
        expect(key({ A: 1, B: "x" })).equals(key({ A: 1, B: "x" }));
        expect(key({ A: 1 })).not.equals(key({ A: "1" }));
        expect(key({ A: 1 })).not.equals(key({ A: 1 }, true));
        expect(key({ A: 1 })).not.equals(key({ A: 1 }, false, false));
        expect(key({ A: 1 })).not.equals(key({ A: 1 }, false, true, true));
        expect(key({ A: 1 }, false, false, true)).not.equals(key({ A: 1 }, false, false));
        expect(key({ A: undefined })).not.equals(key({}));
        expect(key({ A: { b: undefined } })).not.equals(key({ A: {} }));
        expect(key({ A: [ 1, undefined ] })).not.equals(key({ A: [ 1, null ] }));

        // The numbers that JSON writes as null (or 0)
        [ NaN, Infinity, -Infinity, -0 ].forEach((value) => {
            expect(key({ A: value }), String(value)).equals(key({ A: value }));
            expect(key({ A: value }), String(value)).not.equals(key({ A: null }));
            expect(key({ A: value }), String(value)).not.equals(key({ A: 0 }));
        });
        expect(key({ A: Infinity })).not.equals(key({ A: -Infinity }));

        // The objects that JSON writes as {} (or as a string)
        expect(key({ A: /abc/ })).equals(key({ A: /abc/ }));
        expect(key({ A: /abc/ })).not.equals(key({ A: /xyz/ }));
        expect(key({ A: /abc/ })).not.equals(key({ A: /abc/i }));
        expect(key({ A: /abc/ })).not.equals(key({ A: {} }));
        expect(key({ A: new Date(0) })).equals(key({ A: new Date(0) }));
        expect(key({ A: new Date(0) })).not.equals(key({ A: new Date(1) }));
        expect(key({ A: new Date(0) })).not.equals(key({ A: new Date(0).toJSON() }));
        const theGlobal: any = Function("return this")();
        if (typeof theGlobal.Map === "function" && typeof theGlobal.Set === "function") {
            const createMap = (entries: any[][]) => {
                const map = new theGlobal.Map();
                entries.forEach((entry) => map.set(entry[0], entry[1]));
                return map;
            };
            const createSet = (values: any[]) => {
                const set = new theGlobal.Set();
                values.forEach((value) => set.add(value));
                return set;
            };
            expect(key({ A: createMap([ [ "a", 1 ] ]) })).equals(key({ A: createMap([ [ "a", 1 ] ]) }));
            expect(key({ A: createMap([ [ "a", 1 ] ]) })).not.equals(key({ A: createMap([ [ "a", 2 ] ]) }));
            expect(key({ A: createMap([ [ "a", 1 ] ]) })).not.equals(key({ A: createMap([]) }));
            expect(key({ A: createMap([]) })).not.equals(key({ A: createSet([]) }));
            expect(key({ A: createSet([ 1 ]) })).not.equals(key({ A: createSet([ 2 ]) }));
            expect(key({ A: createSet([ 1 ]) })).not.equals(key({ A: {} }));
        }

        // An object without a prototype is a plain object
        const bare = Object.create(null);
        bare.b = 1;
        expect(key({ A: bare })).equals(key({ A: { b: 1 } }));

        // Functions, symbols, values that refer to themselves, objects of other classes and objects with symbol
        // keys cannot be written
        expect(key({ A: () => 1 })).equals(null);
        expect(key({ A: { b: [ () => 1 ] } })).equals(null);
        const defs: any = {};
        defs.self = defs;
        expect(key(defs)).equals(null);
        const list: any[] = [];
        list.push(list);
        expect(key({ A: list })).equals(null);
        class Other {
            public value = 1;
        }
        expect(key({ A: new Other() })).equals(null);
        expect(key({ A: Object.create({ inherited: 1 }) })).equals(null);
        if (typeof theGlobal.Symbol === "function") {
            const withSymbol: any = {};
            withSymbol[theGlobal.Symbol("a")] = 1;
            expect(key({ A: withSymbol })).equals(null);
            expect(key({ A: theGlobal.Symbol("a") })).equals(null);
        }

        // But the same value twice, which does not refer to itself, can
        const shared = { b: 1 };
        expect(key({ A: shared, B: shared })).equals(key({ A: { b: 1 }, B: { b: 1 } }));
    });

    it("keeps the definitions of each plugin apart when the plugins of the build are copies", () => {
        // Such as those of Vite 7, which also replaces the hooks in the copies
        const ctx = createContext();
        const plugins = [ { A: true }, { B: true } ].map((definitions) => rollupPreProc({ definitions }));
        const copies: any[] = plugins.map((plugin) => ({ ...plugin, transform: () => null, buildStart: () => null }));
        plugins.forEach((plugin) => (plugin.buildStart as Function).call(ctx, { plugins: [ { name: "other" } ].concat(copies) }));
        plugins.forEach((plugin) => (plugin.transform as Function).call(ctx, code, "/src/a.ts"));
        const meta = ctx.getModuleInfo("/src/a.ts").meta;
        expect(Object.keys(meta["rollup-pre-proc"])).to.deep.equal([ "0", "1", "changed" ]);
        plugins.forEach((plugin) => {
            expect((plugin.shouldTransformCachedModule as any).handler.call({}, { id: "/src/a.ts", meta, code })).equals(null);
        });
    });

    it("keeps the definitions of each rollup-pre-proc plugin of the build apart", () => {
        const first: IRollupPreProcOptions = { definitions: { DEBUG: true }, include: "**/a.ts" };
        const second: IRollupPreProcOptions = { definitions: {}, include: [ "**/b.ts", "**/c.ts" ] };
        const third: IRollupPreProcOptions = { definitions: { DEBUG: 1 }, include: [ "**/a.ts", "**/c.ts" ] };
        const ids = [ "/src/a.ts", "/src/b.ts", "/src/c.ts", "/src/d.ts" ];
        const metas = buildMetas([ first, second, third ], ids);
        expect(metas["/src/a.ts"]["rollup-pre-proc"]).to.deep.equal({ "0": getTransformKey({ defs: { DEBUG: true } }, false), "2": getTransformKey({ defs: { DEBUG: 1 } }, false) });
        expect(metas["/src/d.ts"]).to.deep.equal({});

        // The same plugins: the cached modules are used, whichever of them processed each module
        ids.forEach((id) => {
            expect(shouldTransformAll([ first, second, third ], id, metas[id]), id).to.deep.equal([ null, null, null ]);
        });

        // Other definitions for one of them, or another order
        expect(shouldTransformAll([ first, second, { ...third, definitions: {} } ], "/src/a.ts", metas["/src/a.ts"])).to.deep.equal([ null, null, true ]);
        expect(shouldTransformAll([ first, second, { ...third, definitions: {} } ], "/src/b.ts", metas["/src/b.ts"])).to.deep.equal([ null, null, null ]);
        expect(shouldTransformAll([ third, second, first ], "/src/a.ts", metas["/src/a.ts"])).to.deep.equal([ true, null, true ]);

        // Without the first one, the module that only it processed is transformed again
        expect(shouldTransformAll([ second, third ], "/src/a.ts", metas["/src/a.ts"])).to.deep.equal([ true, true ]);
        expect(shouldTransformAll([ second, third ], "/src/d.ts", metas["/src/d.ts"])).to.deep.equal([ null, null ]);

        // Without the last one (or the last two), the modules that they processed are transformed again,
        // although no plugin is left at their position
        expect(shouldTransformAll([ first, second ], "/src/a.ts", metas["/src/a.ts"])).to.deep.equal([ true, true ]);
        expect(shouldTransformAll([ first, second ], "/src/b.ts", metas["/src/b.ts"])).to.deep.equal([ null, null ]);
        expect(shouldTransformAll([ first, second ], "/src/c.ts", metas["/src/c.ts"])).to.deep.equal([ true, true ]);
        expect(shouldTransformAll([ first, second ], "/src/d.ts", metas["/src/d.ts"])).to.deep.equal([ null, null ]);
        expect(shouldTransformAll([ first ], "/src/b.ts", metas["/src/b.ts"])).to.deep.equal([ true ]);

        // A plugin that is not in the plugins of the build (such as when another tool runs it) uses the
        // meta-data of the first one, and transforms a module that another one also processed again
        const plugin = rollupPreProc(first);
        (plugin.buildStart as Function).call({}, {});
        const cached = { "rollup-pre-proc": { "0": metas["/src/a.ts"]["rollup-pre-proc"]["0"] } };
        expect((plugin.shouldTransformCachedModule as any).handler.call({}, { id: "/src/a.ts", meta: cached, code })).equals(null);
        expect((plugin.shouldTransformCachedModule as any).handler.call({}, { id: "/src/a.ts", meta: metas["/src/a.ts"], code })).equals(true);
    });
});

// ---------------------------------------------------------------------------
// Config file per build / watch mode
// ---------------------------------------------------------------------------

describe("rollupPreProc - config file per build", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
    let root: string;

    beforeEach(() => {
        root = createTempDir("rpp-build-");
        fs.mkdirSync(path.join(root, ".git"));
    });

    afterEach(() => {
        removeTempDir(root);
    });

    function createContext() {
        const watched: string[] = [];
        return {
            watched,
            addWatchFile: (file: string) => {
                watched.push(file);
            }
        };
    }

    it("re-reads the config file at the start of each build", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] }, definitions: { dbg: { } } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", definitionGroups: "dbg" });
        const ctx = createContext();
        (plugin.buildStart as Function).call(ctx, {});
        expect((plugin.transform as Function).call(ctx, code, path.join(root, "tools/a.ts"))).equals(null);
        expect((plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts")).code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");

        writeConfig(root, { repoRoot: ".", groups: { src: [ "./tools" ] }, definitions: { dbg: { DEBUG: true } } });

        // Still cached within the same build: lib/src is still in the group and DEBUG is still not defined
        expect((plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts")).code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");

        (plugin.buildStart as Function).call(ctx, {});
        expect((plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts"))).equals(null);
        expect((plugin.transform as Function).call(ctx, code, path.join(root, "tools/a.ts"))).equals(null);

        writeConfig(root, { repoRoot: ".", groups: { src: [ "./tools" ] }, definitions: { dbg: { } } });
        (plugin.buildStart as Function).call(ctx, {});
        expect((plugin.transform as Function).call(ctx, code, path.join(root, "tools/a.ts")).code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");
    });

    it("transforms a cached module again when the config file changes between the builds of a plugin", () => {
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, definitionGroups: "dbg" });
        const id = path.join(root, "lib/src/a.ts");
        const buildMeta = (definitions: object) => {
            writeConfig(root, { definitions: { dbg: definitions } });
            const info = { id, meta: {} };
            const ctx = { getModuleInfo: () => info };
            (plugin.buildStart as Function).call(ctx, {});
            (plugin.transform as Function).call(ctx, code, id);
            return info.meta;
        };
        const isTransformed = (meta: object) => (plugin.shouldTransformCachedModule as any).handler.call({}, { id, meta, code });

        const first = buildMeta({ });
        expect(isTransformed(first)).equals(null);

        const second = buildMeta({ DEBUG: true });
        expect(isTransformed(second)).equals(null);
        expect(isTransformed(first)).equals(true);

        expect(buildMeta({ })).to.deep.equal(first);
        expect(isTransformed(second)).equals(true);
    });

    it("re-reads the config file when it changes, without a new build", () => {
        // As in the Vite dev server, which only calls buildStart once
        const cfgFile = writeConfig(root, { definitions: { dbg: { } } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, definitionGroups: "dbg" });
        const ctx = createContext();
        const id = path.join(root, "lib/src/a.ts");
        (plugin.buildStart as Function).call(ctx, {});
        expect((plugin.transform as Function).call(ctx, code, id).code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");

        writeConfig(root, { definitions: { dbg: { DEBUG: true } } });

        // Another file changed: the config is still cached
        (plugin.watchChange as Function).call(ctx, path.join(root, "lib/src/b.ts"), { event: "update" });
        expect((plugin.transform as Function).call(ctx, code, id).code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");

        // The config file changed (Vite passes the path with forward slashes)
        (plugin.watchChange as Function).call(ctx, cfgFile.replace(/\\/g, "/"), { event: "update" });
        expect((plugin.transform as Function).call(ctx, code, id)).equals(null);

        // Changed again, reported with a path that is not normalized
        writeConfig(root, { definitions: { dbg: { } } });
        (plugin.watchChange as Function).call(ctx, path.join(root, "lib") + path.sep + ".." + path.sep + "." + path.sep + "preproc.json", { event: "update" });
        expect((plugin.transform as Function).call(ctx, code, id).code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");
    });

    it("ignores the file changes before the config file is read", () => {
        const cfgFile = writeConfig(root, { definitions: { dbg: { } } });

        // Before the first build
        let plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, definitionGroups: "dbg" });
        expect(() => (plugin.watchChange as Function).call(createContext(), cfgFile, { event: "update" })).not.throws();

        // Without processing the files, the config file is not read
        plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, processFiles: false });
        (plugin.buildStart as Function).call(createContext(), {});
        expect(() => (plugin.watchChange as Function).call(createContext(), cfgFile, { event: "update" })).not.throws();
    });

    it("ignores the file changes without a config file", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const ctx = createContext();
        (plugin.buildStart as Function).call(ctx, {});
        expect(() => (plugin.watchChange as Function).call(ctx, path.join(root, "lib/src/a.ts"), { event: "update" })).not.throws();
        expect((plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts")).code).equals("// #ifdef DEBUG\n//#:(!DEBUG) const x = 1;\n// #endif\n");
    });

    it("adds the config file as a watch dependency of each module it can affect", () => {
        const cfgFile = writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });
        const ctx = createContext();

        (plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/a.ts"));
        (plugin.transform as Function).call(ctx, code, path.join(root, "other/b.ts"));
        (plugin.transform as Function).call(ctx, code, path.join(root, "lib/src/c.css"));

        expect(ctx.watched).to.deep.equal([ cfgFile, cfgFile ]);
    });

    it("does not add a watch dependency without a config file", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const ctx = createContext();
        (plugin.transform as Function).call(ctx, code, "/src/a.ts");
        expect(ctx.watched).to.deep.equal([]);
    });

    it("fails the build at buildStart when the config file is missing, after adding it as a watch file", () => {
        const plugin = rollupPreProc({ configFile: "missing.json", cwd: root });
        const ctx = createContext();
        expect(() => (plugin.buildStart as Function).call(ctx, {})).throws("Config file not found");

        // So that creating or fixing the config file triggers a rebuild in watch mode
        expect(ctx.watched).to.deep.equal([ path.join(root, "missing.json") ]);
    });

    it("adds the config file as a watch file when it is invalid", () => {
        const cfgFile = writeConfig(root, "{ \"definitions\": ");
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root });
        const ctx = createContext();
        expect(() => (plugin.buildStart as Function).call(ctx, {})).throws("Unable to parse config file");
        expect(ctx.watched).to.deep.equal([ cfgFile ]);
    });

    it("adds the config file as a watch file when it is missing or invalid and a module is transformed before buildStart", () => {
        // As when an earlier plugin loads a module in its buildStart hook, which then fails the build
        const cfgFile = writeConfig(root, "{ \"definitions\": ");
        [ [ "preproc.json", "Unable to parse config file" ], [ "missing.json", "Config file not found" ] ].forEach(([ configFile, message ]) => {
            const plugin = rollupPreProc({ configFile, cwd: root });
            const ctx = createContext();
            expect(() => (plugin.transform as Function).call(ctx, code, path.join(root, "a.ts")), configFile).throws(message);
            expect(ctx.watched, configFile).to.deep.equal([ path.join(path.dirname(cfgFile), configFile) ]);
        });
    });

    it("does not read or watch the config file when processFiles is false", () => {
        const plugin = rollupPreProc({ configFile: "missing.json", cwd: root, processFiles: false, processBundle: true });
        const ctx = createContext();
        (plugin.buildStart as Function).call(ctx, {});
        expect((plugin.transform as Function).call(ctx, code, "/src/a.ts")).equals(null);
        expect(ctx.watched).to.deep.equal([]);
    });
});

describe("isSameFile", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    let root: string;

    beforeEach(() => {
        root = createTempDir("rpp-same-");
    });

    afterEach(() => {
        removeTempDir(root);
    });

    it("compares the resolved paths", () => {
        const file = path.join(root, "preproc.json");
        expect(isSameFile(file, root + path.sep + "lib" + path.sep + ".." + path.sep + "." + path.sep + "preproc.json")).equals(true);
        expect(isSameFile(file, file.replace(/\\/g, "/"))).equals(true);
        expect(isSameFile(file, path.join(root, "other.json"))).equals(false);
    });

    it("ignores the case on Windows only", () => {
        // The file does not exist, so the paths through the real path of its folder are compared
        const file = path.join(root, "preproc.json");
        expect(isSameFile(file, file.toUpperCase())).equals(process.platform === "win32");
    });

    it("compares the real paths of a file reached through a symbolic link or junction", function () {
        const real = path.join(root, "real");
        const link = path.join(root, "link");
        fs.mkdirSync(real);
        fs.writeFileSync(path.join(real, "preproc.json"), "{}");
        try {
            fs.symlinkSync(real, link, "junction");
        } catch (e) {
            this.skip();
        }

        try {
            expect(isSameFile(path.join(link, "preproc.json"), path.join(real, "preproc.json"))).equals(true);
            expect(isSameFile(path.join(real, "preproc.json"), path.join(link, "preproc.json"))).equals(true);
            expect(isSameFile(path.join(link, "other.json"), path.join(real, "preproc.json"))).equals(false);

            // Also for a file that does not exist (yet)
            expect(isSameFile(path.join(link, "new.json"), path.join(real, "new.json"))).equals(true);
            expect(isSameFile(path.join(real, "sub/new.json"), path.join(link, "sub/new.json"))).equals(true);
            expect(isSameFile(path.join(link, "sub/new.json"), path.join(real, "new.json"))).equals(false);
        } finally {
            removeLink(link);
        }
    });
});

describe("isInFolders", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    const base = path.resolve(os.tmpdir(), "rpp-folders");

    it("matches files inside a folder and its sub-folders", () => {
        expect(isInFolders(path.join(base, "src/a.ts"), [ path.join(base, "src") ])).equals(true);
        expect(isInFolders(path.join(base, "src/x/y/a.ts"), [ path.join(base, "src") ])).equals(true);
    });

    it("does not match the folder itself, parents, siblings or prefix lookalikes", () => {
        const folders = [ path.join(base, "src") ];
        expect(isInFolders(path.join(base, "src"), folders)).equals(false);
        expect(isInFolders(path.join(base, "a.ts"), folders)).equals(false);
        expect(isInFolders(path.join(base, "lib/a.ts"), folders)).equals(false);
        expect(isInFolders(path.join(base, "src2/a.ts"), folders)).equals(false);
    });

    it("matches a sub-folder whose name starts with two dots", () => {
        expect(isInFolders(path.join(base, "src/..hidden/a.ts"), [ path.join(base, "src") ])).equals(true);
    });

    it("ignores a query string on the module id", () => {
        const folders = [ path.join(base, "src") ];
        expect(isInFolders(path.join(base, "src/a.ts") + "?commonjs-proxy", folders)).equals(true);
        expect(isInFolders(path.join(base, "lib/a.ts") + "?x=../src/a.ts", folders)).equals(false);
        // A query string that would resolve into the folder when it is part of the path
        expect(isInFolders(path.join(base, "lib/a.ts") + "?x=/../../src/a.ts", folders)).equals(false);
    });

    it("returns false when there are no folders", () => {
        expect(isInFolders(path.join(base, "src/a.ts"), [])).equals(false);
    });

    it("does not read the ? of the \\\\?\\ prefix of a Windows long path as a query, and (on Windows only) ignores the prefix", () => {
        expect(stripQuery("\\\\?\\C:\\src\\a.ts?commonjs-proxy")).equals("\\\\?\\C:\\src\\a.ts");
        expect(stripQuery("//?/C:/src/a.ts")).equals("//?/C:/src/a.ts");
        expect(stripQuery("/src/a.ts?\\\\?\\x")).equals("/src/a.ts");

        if (process.platform === "win32") {
            // The prefix is ignored, also for a UNC path
            expect(isInFolders("\\\\?\\" + path.join(base, "src/a.ts"), [ path.join(base, "src") ])).equals(true);
            expect(isInFolders("\\\\?\\" + path.join(base, "src/a.ts") + "?x", [ path.join(base, "src") ])).equals(true);
            expect(isInFolders("\\\\?\\UNC\\server\\share\\src\\a.ts", [ "\\\\server\\share\\src" ])).equals(true);
            expect(isInFolders("\\\\?\\" + path.join(base, "lib/a.ts"), [ path.join(base, "src") ])).equals(false);

            // And the plugin processes the module, also when it matches include / exclude patterns
            // relative to cwd, which do not have the prefix
            const transform = (options: IRollupPreProcOptions, id: string) => (rollupPreProc(options).transform as Function).call({}, "// #ifdef A\na();\n// #endif\n", id);
            const longPath = "\\\\?\\" + path.join(base, "src/a.ts");
            expect(transform({ definitions: {} }, longPath).code).equals("// #ifdef A\n//#:(!A) a();\n// #endif\n");
            expect(transform({ definitions: {}, cwd: base, include: "src/**" }, longPath).code).equals("// #ifdef A\n//#:(!A) a();\n// #endif\n");
            expect(transform({ definitions: {}, cwd: base, include: "src/**" }, longPath + "?x").code).equals("// #ifdef A\n//#:(!A) a();\n// #endif\n");
            expect(transform({ definitions: {}, cwd: base, exclude: "src/**" }, longPath)).equals(null);
            expect(transform({ definitions: {}, cwd: base, include: "lib/**" }, longPath)).equals(null);
        }
    });

    it("returns false for an id that is not an absolute path", () => {
        // Also when the current folder contains the folder
        const cwd = process.cwd();
        const tmp = path.resolve(os.tmpdir());
        process.chdir(tmp);
        try {
            expect(isInFolders("src/a.ts", [ path.join(tmp, "src") ])).equals(false);
            expect(isInFolders("virtual:src/a.ts", [ path.join(tmp, "virtual:src") ])).equals(false);
            expect(isInFolders(path.join(tmp, "src/a.ts"), [ path.join(tmp, "src") ])).equals(true);
        } finally {
            process.chdir(cwd);
        }
    });
});

// ---------------------------------------------------------------------------
// Source map structural checks
// ---------------------------------------------------------------------------

describe("rollupPreProc - source map correctness", () => {
    function callTransform(plugin: any, code: string, id: string) {
        return (plugin.transform as Function).call({}, code, id);
    }

    it("source map version is 3", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/f.ts");
        expect(result.map.version).equals(3);
    });

    it("source map has non-empty mappings", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/f.ts");
        expect(result.map.mappings.length > 0).equals(true);
    });

    it("source map includes original source content", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/f.ts");
        expect(result.map.sourcesContent !== null && result.map.sourcesContent !== undefined).equals(true);
    });

    it("remove mode source map version is 3", () => {
        const plugin = rollupPreProc({ definitions: {}, removeExcluded: true });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/f.ts");
        expect(result.map.version).equals(3);
    });
});

// ---------------------------------------------------------------------------
// ts-preproc runtime exports used by the plugin
// ---------------------------------------------------------------------------

describe("@nevware21/ts-preproc exports", () => {
    it("exports LineEnding as a runtime enum, and not the internal state enums", () => {
        const mod: any = preProc;
        expect(mod.LineEnding.Win).equals(3);
        expect(mod.DefinedState).equals(undefined);
        expect(mod.DirectiveType).equals(undefined);
    });

    it("exports isDirective", () => {
        expect(preProc.isDirective("// #ifdef DEBUG")).equals(true);
        expect(preProc.isDirective("// #region")).equals(false);
    });
});
