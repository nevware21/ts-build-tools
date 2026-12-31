/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { expect } from "@nevware21/tripwire";
import { buildContext, cleanCode, getModuleStarts, processSource } from "../../src/processSource";
import { captureErrors, createTempDir, decodeMappings, findPosition, originalPosition, removeTempDir, sourcePosition, writeConfig } from "./testUtils";

/**
 * Two misspelled #ifdef directives inside an #ifdef block, which start blocks whose lines are included or excluded
 * as those of the enclosing block are: `// #ifdef!TRACE`, with #elif and #else branches, and `// #ifdefLOG`, which
 * has no space before the name and is closed by `// #endifLOG`. Then a pair of the `//#<Directive>:<Comment>` form
 * of the ts-preproc 0.1.5 README, which is reported and ignored
 */
const MISSPELLED_CODE =
    "// #ifdef DEBUG\n" +
    "// #ifdef!TRACE\n" +
    "trace();\n" +
    "// #elif VERBOSE\n" +
    "verbose();\n" +
    "// #else\n" +
    "noTrace();\n" +
    "// #endif\n" +
    "// #ifdefLOG\n" +
    "debugLog();\n" +
    "// #endifLOG\n" +
    "debugOnly();\n" +
    "// #endif\n" +
    "// #ifdef:debug only\n" +
    "log();\n" +
    "// #endif:debug only\n" +
    "always();\n";

// ---------------------------------------------------------------------------
// buildContext
// ---------------------------------------------------------------------------

describe("buildContext", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    let dir: string;

    beforeEach(() => {
        dir = createTempDir("rpp-ctx-");
    });

    afterEach(() => {
        removeTempDir(dir);
    });

    it("returns empty defs when no options provided", () => {
        const ctx = buildContext({});
        expect(ctx).to.deep.equal({ defs: {} });
    });

    it("applies direct definitions", () => {
        const ctx = buildContext({ definitions: { DEBUG: true, VERSION: 2 } });
        expect(ctx.defs).to.deep.equal({ DEBUG: true, VERSION: 2 });
    });

    it("loads definitions from a config file", () => {
        const cfgFile = writeConfig(dir, { definitions: { myGroup: { FEATURE_X: true, LOG_LEVEL: 3 } } });
        const ctx = buildContext({ configFile: cfgFile, definitionGroups: "myGroup" });
        expect(ctx.defs).to.deep.equal({ FEATURE_X: true, LOG_LEVEL: 3 });
    });

    it("resolves the config file against cwd", () => {
        writeConfig(dir, { definitions: { myGroup: { FLAG: true } } });
        const ctx = buildContext({ configFile: "preproc.json", cwd: dir, definitionGroups: "myGroup" });
        expect(ctx.defs).to.deep.equal({ FLAG: true });
    });

    it("uses the config file default definition group when definitionGroups is omitted", () => {
        const cfgFile = writeConfig(dir, {
            default: { definition: "prod", group: "src" },
            definitions: {
                prod: { PRODUCTION: true },
                dev: { DEV_MODE: true }
            }
        });

        expect(buildContext({ configFile: cfgFile }).defs).to.deep.equal({ PRODUCTION: true });
        expect(buildContext({ configFile: cfgFile, definitionGroups: [] }).defs).to.deep.equal({ PRODUCTION: true });
        expect(buildContext({ configFile: cfgFile, definitionGroups: "" }).defs).to.deep.equal({ PRODUCTION: true });
    });

    it("loads several definition groups from a comma-separated string or an array", () => {
        const cfgFile = writeConfig(dir, { definitions: { a: { A: true }, b: { B: true } } });
        expect(buildContext({ configFile: cfgFile, definitionGroups: " a , b " }).defs).to.deep.equal({ A: true, B: true });
        expect(buildContext({ configFile: cfgFile, definitionGroups: [ " a ", "", "b " ] }).defs).to.deep.equal({ A: true, B: true });
    });

    it("lets a later definition group replace only a falsy value, as the CLI does", () => {
        const cfgFile = writeConfig(dir, {
            definitions: {
                first: { A: false, B: 1, C: "" },
                second: { A: true, B: 2, C: "c", D: 4 }
            }
        });

        const ctx = buildContext({ configFile: cfgFile, definitionGroups: "first,second" });
        expect(ctx.defs).to.deep.equal({ A: true, B: 1, C: "c", D: 4 });
    });

    it("direct definitions override config file definitions", () => {
        const cfgFile = writeConfig(dir, { definitions: { myGroup: { VALUE: "from-file", OTHER: 1 } } });
        const ctx = buildContext({
            configFile: cfgFile,
            definitionGroups: "myGroup",
            definitions: { VALUE: "from-options" }
        });
        expect(ctx.defs).to.deep.equal({ VALUE: "from-options", OTHER: 1 });
    });

    it("throws when configFile does not exist", () => {
        expect(() => buildContext({ configFile: "/nonexistent/path/config.json" })).throws("Config file not found");
    });

    it("throws a readable error when the config file is not valid JSON", () => {
        const cfgFile = writeConfig(dir, "{ \"definitions\": ");
        expect(() => buildContext({ configFile: cfgFile })).throws("Unable to parse config file");
    });

    it("throws an error for a config file that is not an object", () => {
        [ "[]", "null", "5", "\"x\"", "[ { \"definitions\": {} } ]" ].forEach((text) => {
            const cfgFile = writeConfig(dir, text);
            expect(() => buildContext({ configFile: cfgFile }), text).throws("[rollup-pre-proc] The config file is not an object: " + cfgFile);
        });
    });

    it("writes a definition group that is not in the config file to console.error, once", () => {
        const cfgFile = writeConfig(dir, { default: { definition: "prod,missing" }, definitions: { prod: { A: 1 } } });
        let { result, errors } = captureErrors(() => buildContext({ configFile: cfgFile, definitionGroups: "prod, nope,nope,toString" }));
        expect(result.defs).to.deep.equal({ A: 1 });
        expect(errors).to.deep.equal([
            "[rollup-pre-proc] Definition group \"nope\" was not found in the definitions of config file: " + cfgFile,
            "[rollup-pre-proc] Definition group \"toString\" was not found in the definitions of config file: " + cfgFile
        ]);

        ({ result, errors } = captureErrors(() => buildContext({ configFile: cfgFile })));
        expect(errors).to.deep.equal([ "[rollup-pre-proc] Definition group \"missing\" was not found in the definitions of config file: " + cfgFile ]);

    });

    it("throws an error for definition groups without a config file", () => {
        // As for a sourceGroup, rather than ignoring them
        expect(() => buildContext({ definitionGroups: "debug" })).throws("[rollup-pre-proc] The definitionGroups option (\"debug\") requires a configFile");
        expect(() => buildContext({ definitionGroups: [ "a", "b" ], definitions: { A: true } })).throws("[rollup-pre-proc] The definitionGroups option (\"a,b\") requires a configFile");
        expect(() => processSource("a();\n", { definitionGroups: "debug" })).throws("requires a configFile");

        // Unless they are empty
        expect(buildContext({ definitionGroups: "", definitions: { A: true } }).defs).to.deep.equal({ A: true });
        expect(buildContext({ definitionGroups: [ " " ] }).defs).to.deep.equal({});
    });
});

// ---------------------------------------------------------------------------
// processSource – comment-out mode (default)
// ---------------------------------------------------------------------------

describe("processSource - comment-out mode", () => {
    it("returns null when source has no directives", () => {
        const code = "const x = 1;\nconst y = 2;\n";
        expect(processSource(code, { definitions: { DEBUG: true } })).equals(null);
    });

    it("returns null when all directives resolve to defined (no lines change)", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n";
        expect(processSource(code, { definitions: { DEBUG: true } })).equals(null);
    });

    it("comments out an ifdef block when define is not set", () => {
        const code =
            "const a = 1;\n" +
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n" +
            "const b = 2;\n";

        expect(processSource(code, { definitions: {} }).code).equals(
            "const a = 1;\n" +
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG) console.log('debug');\n" +
            "// #endif\n" +
            "const b = 2;\n");
    });

    it("comments out an ifndef block when define IS set", () => {
        const code =
            "// #ifndef PRODUCTION\n" +
            "console.log('dev only');\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: { PRODUCTION: true } }).code).equals(
            "// #ifndef PRODUCTION\n" +
            "//#:(!PRODUCTION) console.log('dev only');\n" +
            "// #endif\n");
        expect(processSource(code, { definitions: {} })).equals(null);
    });

    it("handles ifdef / else / endif", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #else\n" +
            "const mode = 'production';\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: {} }).code).equals(
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG) const mode = 'debug';\n" +
            "// #else\n" +
            "const mode = 'production';\n" +
            "// #endif\n");

        expect(processSource(code, { definitions: { DEBUG: true } }).code).equals(
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #else\n" +
            "//#:(!DEBUG) const mode = 'production';\n" +
            "// #endif\n");
    });

    it("includes only the first matching branch of an if / elif / else chain", () => {
        const code =
            "// #if A\n" +
            "a();\n" +
            "// #elif B\n" +
            "b();\n" +
            "// #else\n" +
            "c();\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: { A: true, B: true } }).code).equals(
            "// #if A\n" +
            "a();\n" +
            "// #elif B\n" +
            "//#:(!{B}) b();\n" +
            "// #else\n" +
            "//#:(!!{B}) c();\n" +
            "// #endif\n");

        expect(processSource(code, { definitions: { B: true } }).code).equals(
            "// #if A\n" +
            "//#:(!{A}) a();\n" +
            "// #elif B\n" +
            "b();\n" +
            "// #else\n" +
            "//#:(!B) c();\n" +
            "// #endif\n");
    });

    it("handles //# if expression", () => {
        const code =
            "// #if VERSION > 1\n" +
            "const feature = true;\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: { VERSION: 2 } })).equals(null);
        expect(processSource(code, { definitions: { VERSION: 1 } }).code).equals(
            "// #if VERSION > 1\n" +
            "//#:(!{VERSION > 1}) const feature = true;\n" +
            "// #endif\n");
    });

    it("comments out empty lines inside an excluded block", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "a();\n" +
            "\n" +
            "    \n" +
            "b();\n" +
            "// #endif\n" +
            "\n";

        expect(processSource(code, { definitions: {} }).code).equals(
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG) a();\n" +
            "//#:(!DEBUG) \n" +
            "//#:(!DEBUG)     \n" +
            "//#:(!DEBUG) b();\n" +
            "// #endif\n" +
            "\n");

        expect(processSource(code.replace(/\n/g, "\r\n"), { definitions: {} }).code).equals(
            "// #ifdef DEBUG\r\n" +
            "//#:(!DEBUG) a();\r\n" +
            "//#:(!DEBUG) \r\n" +
            "//#:(!DEBUG)     \r\n" +
            "//#:(!DEBUG) b();\r\n" +
            "// #endif\r\n" +
            "\r\n");
    });

    it("keeps the indentation of the directive", () => {
        const code =
            "function f() {\n" +
            "    // #ifdef DEBUG\n" +
            "    debug();\n" +
            "    // #endif\n" +
            "}\n";

        expect(processSource(code, { definitions: {} }).code).equals(
            "function f() {\n" +
            "    // #ifdef DEBUG\n" +
            "    //#:(!DEBUG) debug();\n" +
            "    // #endif\n" +
            "}\n");
    });

    it("restores previously commented-out content before reprocessing", () => {
        // A source that the ts-preproc CLI has already processed without DEBUG
        const alreadyProcessed =
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG) const x = 1;\n" +
            "// #endif\n";

        expect(processSource(alreadyProcessed, { definitions: { DEBUG: true } }).code).equals(
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n");

        // Same definitions as the CLI used: nothing changes
        expect(processSource(alreadyProcessed, { definitions: {} })).equals(null);
    });

    it("restores indented lines commented out by the ts-preproc CLI", () => {
        // As the CLI comments out an indented block, including a less indented and an empty line
        const alreadyProcessed =
            "function f() {\n" +
            "    // #ifdef DEBUG\n" +
            "    //#:(!DEBUG) debug();\n" +
            "    //#:(!DEBUG)     nested();\n" +
            "  //#:(!DEBUG) less();\n" +
            "//#:(!DEBUG) \n" +
            "    // #endif\n" +
            "}\n";

        expect(processSource(alreadyProcessed, { definitions: { DEBUG: true } }).code).equals(
            "function f() {\n" +
            "    // #ifdef DEBUG\n" +
            "    debug();\n" +
            "        nested();\n" +
            "  less();\n" +
            "\n" +
            "    // #endif\n" +
            "}\n");

        // Same definitions as the CLI used: nothing changes
        expect(processSource(alreadyProcessed, { definitions: {} })).equals(null);
        expect(processSource(alreadyProcessed, { definitions: {}, removeExcluded: true }).code).equals("function f() {\n}\n");
    });

    it("handles nested ifdef blocks", () => {
        const code =
            "// #ifdef OUTER\n" +
            "const outer = true;\n" +
            "// #ifdef INNER\n" +
            "const inner = true;\n" +
            "// #endif\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: { OUTER: true } }).code).equals(
            "// #ifdef OUTER\n" +
            "const outer = true;\n" +
            "// #ifdef INNER\n" +
            "//#:(!INNER) const inner = true;\n" +
            "// #endif\n" +
            "// #endif\n");
    });

    it("handles define and undef directives", () => {
        const code =
            "// #define RUNTIME_FLAG\n" +
            "// #define TEMP\n" +
            "// #undef TEMP\n" +
            "// #ifdef RUNTIME_FLAG\n" +
            "const flag = true;\n" +
            "// #endif\n" +
            "// #ifdef TEMP\n" +
            "const temp = true;\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: {} }).code).equals(
            "// #define RUNTIME_FLAG\n" +
            "// #define TEMP\n" +
            "// #undef TEMP\n" +
            "// #ifdef RUNTIME_FLAG\n" +
            "const flag = true;\n" +
            "// #endif\n" +
            "// #ifdef TEMP\n" +
            "//#:(!TEMP) const temp = true;\n" +
            "// #endif\n");
    });

    it("does not let a #define leak into the next module", () => {
        const options = { definitions: {} };
        expect(processSource("// #define FLAG\n", options)).equals(null);
        expect(processSource("// #ifdef FLAG\nflag();\n// #endif\n", options).code).equals(
            "// #ifdef FLAG\n//#:(!FLAG) flag();\n// #endif\n");
    });

    it("handles CRLF line endings", () => {
        const code =
            "const a = 1;\r\n" +
            "// #ifdef DEBUG\r\n" +
            "console.log('debug');\r\n" +
            "// #endif\r\n" +
            "const b = 2;";

        expect(processSource(code, { definitions: {} }).code).equals(
            "const a = 1;\r\n" +
            "// #ifdef DEBUG\r\n" +
            "//#:(!DEBUG) console.log('debug');\r\n" +
            "// #endif\r\n" +
            "const b = 2;");
    });

    it("ignores other //# comments", () => {
        const code =
            "// #region helpers\n" +
            "const a = 1;\n" +
            "// #endregion\n" +
            "//# sourceMappingURL=file.js.map\n";

        const { result, errors } = captureErrors(() => processSource(code, { definitions: {} }));
        expect(result).equals(null);
        expect(errors).to.deep.equal([]);
    });

    it("writes the problems to console.error with their line number", () => {
        const { errors } = captureErrors(() => processSource("a();\n// #endfi\n// #ifdef A\nb();\n", { definitions: {} }));
        expect(errors).to.deep.equal([
            "Unknown/Unsupported directive [endfi] (line 2)",
            "#ifdef is not closed by an #endif (line 3)"
        ]);
    });

    it("comments out the lines of a misspelled #ifdef block only when the enclosing block is excluded", () => {
        const { result, errors } = captureErrors(() => processSource(MISSPELLED_CODE, { definitions: {} }));
        expect(result.code).equals(
            "// #ifdef DEBUG\n" +
            "// #ifdef!TRACE\n" +
            "//#:(!DEBUG) trace();\n" +
            "// #elif VERBOSE\n" +
            "//#:(!DEBUG) verbose();\n" +
            "// #else\n" +
            "//#:(!DEBUG) noTrace();\n" +
            "// #endif\n" +
            "// #ifdefLOG\n" +
            "//#:(!DEBUG) debugLog();\n" +
            "// #endifLOG\n" +
            "//#:(!DEBUG) debugOnly();\n" +
            "// #endif\n" +
            "// #ifdef:debug only\n" +
            "log();\n" +
            "// #endif:debug only\n" +
            "always();\n");
        expect(errors).to.deep.equal([
            "Unknown/Unsupported directive [ifdef!TRACE] (line 2)",
            "Unknown/Unsupported directive [ifdefLOG] (line 9)",
            "Unknown/Unsupported directive [endifLOG] (line 11)",
            "Unknown/Unsupported directive [ifdef:debug only] (line 14)",
            "Unknown/Unsupported directive [endif:debug only] (line 16)"
        ]);

        expect(captureErrors(() => processSource(MISSPELLED_CODE, { definitions: { DEBUG: true } })).result).equals(null);
    });

    it("throws an error with the line number for an invalid #if expression", () => {
        let err: any = null;
        try {
            processSource("a();\n// #if A &&\nb();\n// #endif\n", { definitions: {} });
        } catch (e) {
            err = e;
        }

        expect(err && err.message).contains("Invalid #if expression [A &&]");
        expect(err.line).equals(2);
    });

    it("returns only the code and a null map when sourceMap is false", () => {
        const code = "// #ifdef A\na();\n// #endif\n";
        expect(processSource(code, { sourceMap: false })).to.deep.equal({ code: "// #ifdef A\n//#:(!A) a();\n// #endif\n", map: null });
        expect(processSource(code, { sourceMap: false, removeExcluded: true })).to.deep.equal({ code: "", map: null });
        expect(Object.keys(processSource(code, {}))).to.deep.equal([ "code", "map" ]);
    });

    it("maps the output back to the original positions", () => {
        const code =
            "const a = 1;\n" +
            "// #ifdef DEBUG\n" +
            "    debug(a);\n" +
            "// #endif\n" +
            "//#:(!PROD) restored(a);\n" +
            "const b = 2;\n";

        const result = processSource(code, { definitions: {} }, "/test/file.ts");
        expect(result.code).equals(
            "const a = 1;\n" +
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG)     debug(a);\n" +
            "// #endif\n" +
            "restored(a);\n" +
            "const b = 2;\n");

        expect(result.map.version).equals(3);
        expect(result.map.sources).to.deep.equal([ "/test/file.ts" ]);
        expect(result.map.sourcesContent).to.deep.equal([ code ]);

        [ "debug(a)", "(a);\n// #endif", "restored(a)", "(a);\nconst", "const b", "2;" ].forEach((text) => {
            expect(originalPosition(result.map, findPosition(result.code, text)), text).to.deep.equal(sourcePosition(0, code, text));
        });

        // A mapping for each word and each other character (MagicString's hires: "boundary"), rather
        // than for each character
        expect(decodeMappings(result.map.mappings)[0].map((segment) => segment[0])).to.deep.equal([ 0, 5, 6, 7, 8, 9, 10, 11 ]);
    });

    it("maps the start of a restored line that starts with a slash to its code, not to the //#:", () => {
        [ "", "  ", "\t" ].forEach((indent) => {
            [ "/re/.test(a);", "/* a */ b();", "// a", "/", "//", "  /re/.test(a);" ].forEach((text) => {
                const code = "a();\n" + indent + "//#:(!X) " + text + "\n";
                const result = processSource(code, {}, "a.js");
                expect(result.code, JSON.stringify(code)).equals("a();\n" + indent + text + "\n");

                const segments = decodeMappings(result.map.mappings)[1];
                const start = indent.length + /^\s*/.exec(text)[0].length;
                const mapped = segments.filter((segment) => segment[0] === start)[0];
                expect(mapped.slice(1, 4), JSON.stringify(code)).to.deep.equal([ 0, 1, start + "//#:(!X) ".length ]);

                // Its indentation is not moved
                expect(segments.slice(0, indent.length).map((segment) => segment.slice(0, 4)), JSON.stringify(code)).to.deep.equal(
                    indent.split("").map((char, idx) => [ idx, 0, 1, idx ]));
            });
        });
    });

    // Lines that ts-preproc encodes when it comments them out, as bundlers, minifiers and TypeScript read the
    // annotations in any comment, and apply them to the code that follows it
    const ENCODED: string[] = [
        "const a = /*#__PURE__*/ u1(u2());",
        "    const a = /* @__PURE__ */ u1(u2());",
        "u1(/*#__PURE__*/ u2(), /*@__PURE__*/ u3());",
        "#__PURE__ u1",
        "@u1() u2",
        "@#% u1 %@# u2 #%@",
        "//#__PURE__ u1",
        "/** @internal */ export function u1() {}",
        "import { u1 } from \"@internal/u2\";",
        "/** @jsx u1 @jsxFrag u2 */",
        " * @internal",
        "u1(\"%40 %23 %25 #\", u2 % u3);",
        "@"
    ];

    // Lines that it does not encode
    const NOT_ENCODED: string[] = [ "u1(\"%40 %23 %25\", u2 % u3);", "%", "// %40internal u1" ];

    const encode = (text: string) => text.replace(/[@#%]/g, (ch) => encodeURIComponent(ch));
    const getCode = (line: string) => "// #ifdef NOPE\n" + line + "\n// #endif\nlive();\n";
    const getCommented = (text: string) => ENCODED.indexOf(text) >= 0 ? "//#:(%!NOPE) " + encode(text) : "//#:(!NOPE) " + text;

    it("encodes the annotations of the lines that it comments out, so they don't apply to the code that follows", () => {
        expect(processSource(getCode("/*#__PURE__*/ a(\"@b\") % 2;"), {}).code).equals(getCode("//#:(%!NOPE) /*%23__PURE__*/ a(\"%40b\") %25 2;"));

        ENCODED.concat(NOT_ENCODED).forEach((text) => {
            const expected = getCode(getCommented(text));
            expect(processSource(getCode(text), {}).code, text).equals(expected);

            // Also after another line that is commented out
            expect(processSource(getCode("first();\n" + text), {}).code, text).equals(getCode("//#:(!NOPE) first();\n" + getCommented(text)));

            // Also a line that an earlier version of the ts-preproc CLI commented out, which it did not encode
            [ "//#:(!NOPE) ", "//#: ", "// #:(!OTHER) " ].forEach((prefix) => {
                const code = getCode(prefix + text);
                const result = processSource(code, {});
                expect(result ? result.code : code, prefix + text).equals(expected);
            });

            // Nothing is left to change
            expect(processSource(expected, {}), text).equals(null);
        });

        // Not the other code
        [
            "const a = /*#__PURE__*/ u1();",
            "/** @internal */\nexport const a = \"%40\";",
            "// #ifndef NOPE\n/*@__PURE__*/ u1();\n/** @internal */\n// #endif"
        ].forEach((code) => {
            expect(processSource(code, {}), code).equals(null);
        });

        // Nor the lines that are removed
        const removed = processSource("// #ifdef NOPE\n/*#__PURE__*/ u1();\n// #endif\n/*#__PURE__*/ u2();\n", { removeExcluded: true });
        expect(removed.code).equals("/*#__PURE__*/ u2();\n");
    });

    it("restores the exact text of the lines that were commented out", () => {
        ENCODED.concat(NOT_ENCODED).forEach((text) => {
            // By this version, and by an earlier version of the ts-preproc CLI
            [ getCommented(text), "//#:(!NOPE) " + text ].forEach((line) => {
                expect(processSource(getCode(line), { definitions: { NOPE: 1 } }).code, line).equals(getCode(text));
                expect(processSource(getCode(line), { definitions: { NOPE: 1 }, removeExcluded: true }).code, line).equals(text + "\nlive();\n");
            });
        });

        // Not the text before a line separator, when only the text after it was commented out
        expect(processSource("u1(\"%40 @\");\u2028//#:(%!A) u3(\"%40\");\n", {}).code).equals("u1(\"%40 @\");\u2028u3(\"@\");\n");
    });

    it("maps the code of a line that is encoded or restored", () => {
        ENCODED.concat(NOT_ENCODED).forEach((text) => {
            const check = (code: string, definitions: { [name: string]: any }) => {
                const result = processSource(code, { definitions }, "a.js");
                [ "u1", "u2", "u3", "live" ].filter((name) => code.indexOf(name) >= 0).forEach((name) => {
                    expect(originalPosition(result.map, findPosition(result.code, name)), name + " in " + code).to.deep.equal(sourcePosition(0, code, name));
                });
            };

            check(getCode(text), {});
            check(getCode("    " + text), {});
            check(getCode(getCommented(text)), { NOPE: 1 });
            check(getCode("//#:(!NOPE) " + text), { NOPE: 1 });
            if (ENCODED.indexOf(text) >= 0) {
                // Commented out by an earlier version of the ts-preproc CLI, and still excluded
                check(getCode("//#:(!NOPE) " + text), {});
            }
        });
    });
});

// ---------------------------------------------------------------------------
// processSource – remove mode
// ---------------------------------------------------------------------------

describe("processSource - remove mode (removeExcluded: true)", () => {
    it("completely removes an excluded ifdef block and its directive lines", () => {
        const code =
            "const a = 1;\n" +
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n" +
            "const b = 2;\n";

        expect(processSource(code, { definitions: {}, removeExcluded: true }).code).equals(
            "const a = 1;\n" +
            "const b = 2;\n");
    });

    it("removes the directive lines when nothing is excluded", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: { DEBUG: true }, removeExcluded: true }).code).equals("const x = 1;\n");
    });

    it("returns null when there are no directives", () => {
        expect(processSource("const x = 1;\n", { definitions: {}, removeExcluded: true })).equals(null);
    });

    it("removes the lines of a misspelled #ifdef block only when the enclosing block is excluded, and the misspelled directive lines", () => {
        const excluded = captureErrors(() => processSource(MISSPELLED_CODE, { definitions: {}, removeExcluded: true }, "/test/misspelled.ts")).result;
        expect(excluded.code).equals(
            "log();\n" +
            "always();\n");

        const included = captureErrors(() => processSource(MISSPELLED_CODE, { definitions: { DEBUG: true }, removeExcluded: true }, "/test/misspelled.ts")).result;
        expect(included.code).equals(
            "trace();\n" +
            "verbose();\n" +
            "noTrace();\n" +
            "debugLog();\n" +
            "debugOnly();\n" +
            "log();\n" +
            "always();\n");

        // The lines that are kept map back to their original positions, after the removed misspelled
        // directive lines
        [ "log();", "always();" ].forEach((text) => {
            expect(originalPosition(excluded.map, findPosition(excluded.code, text)), text).to.deep.equal(sourcePosition(0, MISSPELLED_CODE, text));
        });
        [ "trace();", "verbose();", "noTrace();", "debugLog();", "debugOnly();", "log();", "always();" ].forEach((text) => {
            expect(originalPosition(included.map, findPosition(included.code, text)), text).to.deep.equal(sourcePosition(0, MISSPELLED_CODE, text));
        });
    });

    it("keeps the included branch of an else", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #else\n" +
            "const mode = 'production';\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: { DEBUG: true }, removeExcluded: true }).code).equals("const mode = 'debug';\n");
        expect(processSource(code, { definitions: {}, removeExcluded: true }).code).equals("const mode = 'production';\n");
    });

    it("produces no output for a file consisting only of an excluded block", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif";

        expect(processSource(code, { definitions: {}, removeExcluded: true }).code).equals("");
    });

    it("handles nested blocks and empty lines", () => {
        const code =
            "// #ifdef OUTER\n" +
            "const outer = true;\n" +
            "// #ifdef INNER\n" +
            "\n" +
            "const inner = true;\n" +
            "// #endif\n" +
            "\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: { OUTER: true }, removeExcluded: true }).code).equals(
            "const outer = true;\n" +
            "\n");
    });

    it("keeps comments that are not directives", () => {
        const code =
            "// This is a regular comment\n" +
            "// #region helpers\n" +
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n" +
            "const y = 2; // inline comment\n" +
            "// #endregion\n" +
            "//# sourceMappingURL=file.js.map\n";

        expect(processSource(code, { definitions: {}, removeExcluded: true }).code).equals(
            "// This is a regular comment\n" +
            "// #region helpers\n" +
            "const y = 2; // inline comment\n" +
            "// #endregion\n" +
            "//# sourceMappingURL=file.js.map\n");
    });

    it("applies its own definitions to a file processed by the ts-preproc CLI", () => {
        // Processed by the CLI with PROD defined
        const code =
            "// #ifdef PROD\n" +
            "prod();\n" +
            "// #else\n" +
            "//#:(!PROD) dev();\n" +
            "// #endif\n";

        expect(processSource(code, { definitions: {}, removeExcluded: true }).code).equals("dev();\n");
        expect(processSource(code, { definitions: { PROD: true }, removeExcluded: true }).code).equals("prod();\n");
    });

    it("handles CR and CRLF line endings", () => {
        const code = "a();\r\n// #ifdef DEBUG\r\ndebug();\r\n// #endif\r\nb();\r\n";
        expect(processSource(code, { definitions: {}, removeExcluded: true }).code).equals("a();\r\nb();\r\n");
        expect(processSource(code.replace(/\r\n/g, "\r"), { definitions: {}, removeExcluded: true }).code).equals("a();\rb();\r");
    });

    it("maps the output back to the original positions", () => {
        const code =
            "const a = 1;\n" +
            "// #ifdef DEBUG\n" +
            "debug(a);\n" +
            "// #endif\n" +
            "    const b = a + 1;\n";

        const result = processSource(code, { definitions: {}, removeExcluded: true }, "/test/remove.ts");
        expect(result.code).equals("const a = 1;\n    const b = a + 1;\n");
        expect(result.map.sources).to.deep.equal([ "/test/remove.ts" ]);
        [ "const b", "a + 1", "1;\n" ].forEach((text) => {
            expect(originalPosition(result.map, findPosition(result.code, text)), text).to.deep.equal(sourcePosition(0, code, text));
        });
    });
});

// ---------------------------------------------------------------------------
// processSource – config file integration
// ---------------------------------------------------------------------------

describe("processSource - config file integration", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    let dir: string;

    beforeEach(() => {
        dir = createTempDir("rpp-cfg-");
    });

    afterEach(() => {
        removeTempDir(dir);
    });

    it("loads definitions from config and applies them", () => {
        const cfgFile = writeConfig(dir, { definitions: { release: { PRODUCTION: true } } });
        const code =
            "// #ifdef PRODUCTION\n" +
            "const isProduction = true;\n" +
            "// #endif\n" +
            "// #ifdef DEBUG\n" +
            "const isDebug = true;\n" +
            "// #endif\n";

        expect(processSource(code, { configFile: cfgFile, definitionGroups: "release" }).code).equals(
            "// #ifdef PRODUCTION\n" +
            "const isProduction = true;\n" +
            "// #endif\n" +
            "// #ifdef DEBUG\n" +
            "//#:(!DEBUG) const isDebug = true;\n" +
            "// #endif\n");
    });

    it("merges config file and direct definitions (direct wins)", () => {
        const cfgFile = writeConfig(dir, { definitions: { base: { LEVEL: 1 } } });
        const code =
            "// #if LEVEL > 1\n" +
            "const advanced = true;\n" +
            "// #endif\n";

        expect(processSource(code, { configFile: cfgFile, definitionGroups: "base" })).not.equals(null);
        expect(processSource(code, { configFile: cfgFile, definitionGroups: "base", definitions: { LEVEL: 3 } })).equals(null);
    });

    it("supports a config file with comments", () => {
        const cfgFile = writeConfig(dir, [
            "{",
            "  // This is a comment",
            "  \"definitions\": {",
            "    \"grp\": {",
            "      // Another comment",
            "      \"FLAG\": true,",
            "      \"URL\": \"https://example.com\",",
            "    }",
            "  }",
            "}"
        ].join("\n"));

        expect(buildContext({ configFile: cfgFile, definitionGroups: "grp" }).defs).to.deep.equal({ FLAG: true, URL: "https://example.com" });
    });
});

// ---------------------------------------------------------------------------
// cleanCode (bundle cleanup)
// ---------------------------------------------------------------------------

describe("cleanCode", () => {
    it("removes directive lines and commented out lines without evaluating or restoring anything", () => {
        const code =
            "a();\n" +
            "// #ifdef DEBUG\n" +
            "debug();\n" +
            "// #else\n" +
            "//#:(DEBUG) release();\n" +
            "    //#:(!PROD) dev();\n" +
            "//#: other();\n" +
            "// #endif\n" +
            "b();\n";

        expect(cleanCode(code, "bundle.js").code).equals(
            "a();\n" +
            "debug();\n" +
            "b();\n");
    });

    it("keeps comments that are not directives", () => {
        const code =
            "// #region helpers\n" +
            "a(); // #ifdef DEBUG\n" +
            "/* //#:(!A) */\n" +
            "// #endregion\n" +
            "//# sourceMappingURL=bundle.js.map\n";

        expect(cleanCode(code, "bundle.js")).equals(null);
    });

    it("does not remove a comment that ts-preproc does not restore", () => {
        const code = "//#:foo\n//#:(!A)b();\n//  #: c();\n//#:(!A) d();\n";
        expect(cleanCode(code, "bundle.js").code).equals("//#:foo\n//#:(!A)b();\n//  #: c();\n");

        // Nor a line with code before a line separator
        expect(cleanCode("a();\u2028//#: b();\n//#: c();\nd();\n", "bundle.js").code).equals("a();\u2028//#: b();\nd();\n");
    });

    it("does not generate a source map when sourceMap is false", () => {
        const code = "a();\n// #ifdef DEBUG\n//#:(!DEBUG) debug();\n// #endif\n";
        // The lines after a removed line are moved, so the plugin leaves the map out
        expect(cleanCode(code, "bundle.js", false)).to.deep.equal({ code: "a();\n", map: null, moved: true });
        expect(cleanCode(code, "bundle.js", true).map.mappings).not.equals("");
    });

    it("maps the output back to the chunk", () => {
        const code = "a();\n// #ifdef DEBUG\n//#:(!DEBUG) debug();\n// #endif\n  b();\n";
        const result = cleanCode(code, "out/bundle.js");

        expect(result.code).equals("a();\n  b();\n");
        expect(result.map.sources).to.deep.equal([ "out/bundle.js" ]);
        expect(originalPosition(result.map, findPosition(result.code, "b()"))).to.deep.equal(sourcePosition(0, code, "b()"));
        expect(originalPosition(result.map, findPosition(result.code, "();\n  b"))).to.deep.equal(sourcePosition(0, code, "();\n// #ifdef"));
    });

    it("removes the first line of a module that starts after other code on the same line, keeping its line ending", () => {
        const code = "a();// #ifdef DEBUG\r\nb();//#:(!A) c();\nd();e(); // #endif\n";
        // The second one is at the start of a line
        const starts = [ 4, 21, 25, 43 ];
        expect(code.substring(4, 6) + code.substring(21, 23) + code.substring(25, 27) + code.substring(43, 45)).equals("//b(//e(");

        const result = cleanCode(code, "bundle.js", true, starts);
        expect(result.code).equals("a();\r\nb();\nd();e(); // #endif\n");
        expect(originalPosition(result.map, findPosition(result.code, "b()"))).to.deep.equal(sourcePosition(0, code, "b()"));

        // Not without the starts, or at the start of a line
        expect(cleanCode(code, "bundle.js")).equals(null);
        expect(cleanCode("// #ifdef A\na();\n", "bundle.js", true, [ 0 ]).code).equals("a();\n");
    });
});

// ---------------------------------------------------------------------------
// getModuleStarts (bundle cleanup with output.compact)
// ---------------------------------------------------------------------------

describe("getModuleStarts", () => {
    it("returns the positions of the modules that start with a preprocessor comment after other code on the same line, in their order", () => {
        const a = "// #ifdef A\na();\n";
        const b = "//#:(!B) b();\r\nb2();";
        const d = "  // #endif\nd();\n";
        const code = "x();" + a + b + b + "c();" + d + a;
        expect(getModuleStarts(code, {
            "/a.js": { code: a },
            "/b.js": { code: b },
            "/b2.js": { code: b },
            "/c.js": { code: "c();" },
            "/empty.js": { code: "" },
            "/removed.js": { code: null },
            "/d.js": { code: d },
            "/a2.js": { code: a }
        })).to.deep.equal([ 4, 4 + a.length + b.length, 8 + a.length + b.length * 2 ]);
    });

    it("skips the modules that start with other code, also when a later line is a preprocessor comment", () => {
        expect(getModuleStarts("x();a();b();\n// #endif\n// other\n", {
            "/a.js": { code: "a();" },
            "/b.js": { code: "b();\n// #endif\n" },
            "/other.js": { code: "// other\n" }
        })).to.deep.equal([]);
    });

    it("does not look for each module in a large chunk of a single line", function () {
        // A chunk of 3000 modules (about 10 MB) took 28 seconds when each of them was looked for and checked
        this.timeout(60000);
        const modules: { [id: string]: { code: string } } = {};
        const chunk: string[] = [];
        for (let lp = 0; lp < 3000; lp++) {
            const code = "function f" + lp + "(){" + new Array(100).join("var x" + lp + "=" + lp + ";console.log(x" + lp + ");") + "}";
            modules["/src/m" + lp + ".js"] = { code };
            chunk.push(code);
        }

        const code = chunk.join("");
        const start = Date.now();
        expect(getModuleStarts(code, modules)).to.deep.equal([]);
        expect(cleanCode(code, "bundle.js", true, [])).equals(null);
        expect(Date.now() - start).is.lessThan(10000);
    });

    it("skips a module that is not found, and returns no positions without the modules", () => {
        const a = "// #endif\na();";
        const b = "// #else\nb();";
        const code = "x();" + a + b;
        expect(getModuleStarts(code, { "/b.js": { code: b }, "/a.js": { code: a }, "/other.js": { code: "// #else\nother();" } })).to.deep.equal([ 4 + a.length ]);
        expect(getModuleStarts(code, {})).to.deep.equal([]);
        expect(getModuleStarts(code, undefined)).to.deep.equal([]);
        expect(getModuleStarts(code, null)).to.deep.equal([]);
    });
});
