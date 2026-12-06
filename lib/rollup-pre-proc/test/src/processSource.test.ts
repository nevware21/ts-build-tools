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
import { processSource, buildContext } from "../../src/processSource";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function writeTempConfig(obj: object): string {
    const tmpFile = path.join(os.tmpdir(), `rpp-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(tmpFile, JSON.stringify(obj, null, 2), "utf-8");
    return tmpFile;
}

function removeTempFile(file: string) {
    try {
        fs.unlinkSync(file);
    } catch (_) { /* ignore */ }
}

// ---------------------------------------------------------------------------
// buildContext
// ---------------------------------------------------------------------------

describe("buildContext", () => {
    it("returns empty defs when no options provided", () => {
        const ctx = buildContext({});
        expect(Object.keys(ctx.defs).length).equals(0);
        expect(ctx.states.length).equals(0);
    });

    it("applies direct definitions", () => {
        const ctx = buildContext({ definitions: { DEBUG: true, VERSION: 2 } });
        expect(ctx.defs["DEBUG"]).equals(true);
        expect(ctx.defs["VERSION"]).equals(2);
    });

    it("loads definitions from a config file", () => {
        const cfgFile = writeTempConfig({
            definitions: {
                myGroup: { FEATURE_X: true, LOG_LEVEL: 3 }
            }
        });
        try {
            const ctx = buildContext({ configFile: cfgFile, definitionGroups: "myGroup" });
            expect(ctx.defs["FEATURE_X"]).equals(true);
            expect(ctx.defs["LOG_LEVEL"]).equals(3);
        } finally {
            removeTempFile(cfgFile);
        }
    });

    it("uses the config file default definition group when definitionGroups is omitted", () => {
        const cfgFile = writeTempConfig({
            default: { definition: "prod", group: "src" },
            definitions: {
                prod: { PRODUCTION: true },
                dev: { DEV_MODE: true }
            }
        });
        try {
            const ctx = buildContext({ configFile: cfgFile });
            expect(ctx.defs["PRODUCTION"]).equals(true);
            expect(ctx.defs["DEV_MODE"]).equals(undefined);
        } finally {
            removeTempFile(cfgFile);
        }
    });

    it("direct definitions override config file definitions", () => {
        const cfgFile = writeTempConfig({
            definitions: { myGroup: { VALUE: "from-file" } }
        });
        try {
            const ctx = buildContext({
                configFile: cfgFile,
                definitionGroups: "myGroup",
                definitions: { VALUE: "from-options" }
            });
            expect(ctx.defs["VALUE"]).equals("from-options");
        } finally {
            removeTempFile(cfgFile);
        }
    });

    it("throws when configFile does not exist", () => {
        let threw = false;
        try {
            buildContext({ configFile: "/nonexistent/path/config.json" });
        } catch (e) {
            threw = true;
            expect((e as Error).message.includes("not found")).equals(true);
        }
        expect(threw).equals(true);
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

        const result = processSource(code, { definitions: {} });
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(true);
        // The original text is still present (commented)
        expect(result.code.includes("console.log('debug')")).equals(true);
        // Non-excluded lines are unchanged
        expect(result.code.includes("const a = 1;")).equals(true);
        expect(result.code.includes("const b = 2;")).equals(true);
    });

    it("does not comment out an ifdef block when define IS set", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #endif\n";
        expect(processSource(code, { definitions: { DEBUG: true } })).equals(null);
    });

    it("comments out an ifndef block when define IS set", () => {
        const code =
            "// #ifndef PRODUCTION\n" +
            "console.log('dev only');\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: { PRODUCTION: true } });
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(true);
    });

    it("does not comment out an ifndef block when define is NOT set", () => {
        const code =
            "// #ifndef PRODUCTION\n" +
            "console.log('dev only');\n" +
            "// #endif\n";
        expect(processSource(code, { definitions: {} })).equals(null);
    });

    it("handles ifdef / else / endif — ifdef block excluded, else block kept", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #else\n" +
            "const mode = 'production';\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: {} });
        expect(result !== null).equals(true);
        // The debug branch is commented out
        expect(result.code.includes("//#:")).equals(true);
        // The production branch is kept verbatim
        expect(result.code.includes("const mode = 'production';")).equals(true);
    });

    it("handles ifdef / else / endif — ifdef block kept, else block excluded", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #else\n" +
            "const mode = 'production';\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: { DEBUG: true } });
        expect(result !== null).equals(true);
        expect(result.code.includes("const mode = 'debug';")).equals(true);
        // The else branch is commented out
        expect(result.code.includes("//#:")).equals(true);
    });

    it("handles //# if expression", () => {
        const code =
            "// #if VERSION > 1\n" +
            "const feature = true;\n" +
            "// #endif\n";

        // VERSION = 2, so 2 > 1 is true → block is included → no changes
        expect(processSource(code, { definitions: { VERSION: 2 } })).equals(null);

        // VERSION = 1, so 1 > 1 is false → block is excluded
        const result = processSource(code, { definitions: { VERSION: 1 } });
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(true);
    });

    it("returns a valid source map", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: {} }, "/test/file.ts");
        expect(result !== null).equals(true);
        expect(result.map !== null && result.map !== undefined).equals(true);
        expect(typeof result.map.mappings).equals("string");
        expect(result.map.sources[0]).equals("/test/file.ts");
    });

    it("restores previously commented-out content before reprocessing", () => {
        // Simulate a source that has already been processed (has //#: markers)
        const alreadyProcessed =
            "// #ifdef DEBUG\n" +
            "//#: (DEBUG) const x = 1;\n" +
            "// #endif\n";

        // Reprocess with DEBUG now defined — the restored line should be kept
        const result = processSource(alreadyProcessed, { definitions: { DEBUG: true } });
        // After undefSrc, the //#: line is restored, convertFile sees DEBUG defined
        // so no further changes → result may be non-null because cleanCode !== code
        if (result !== null) {
            expect(result.code.includes("//#:")).equals(false);
            expect(result.code.includes("const x = 1;")).equals(true);
        }
    });

    it("handles nested ifdef blocks", () => {
        const code =
            "// #ifdef OUTER\n" +
            "const outer = true;\n" +
            "// #ifdef INNER\n" +
            "const inner = true;\n" +
            "// #endif\n" +
            "// #endif\n";

        // OUTER defined, INNER not → inner block commented out, outer block kept
        const result = processSource(code, { definitions: { OUTER: true } });
        expect(result !== null).equals(true);
        expect(result.code.includes("const outer = true;")).equals(true);
        expect(result.code.includes("//#:")).equals(true);
    });

    it("handles multiple independent ifdef blocks", () => {
        const code =
            "// #ifdef A\n" +
            "const a = 1;\n" +
            "// #endif\n" +
            "// #ifdef B\n" +
            "const b = 2;\n" +
            "// #endif\n";

        // A defined, B not → b block commented out
        const result = processSource(code, { definitions: { A: true } });
        expect(result !== null).equals(true);
        expect(result.code.includes("const a = 1;")).equals(true);
        expect(result.code.includes("const b = 2;")).equals(true);
        expect(result.code.includes("//#:")).equals(true);
    });

    it("handles define directive inside an active block", () => {
        const code =
            "// #define RUNTIME_FLAG\n" +
            "// #ifdef RUNTIME_FLAG\n" +
            "const flag = true;\n" +
            "// #endif\n";

        // RUNTIME_FLAG is not pre-defined but is defined inline → block is kept
        expect(processSource(code, { definitions: {} })).equals(null);
    });

    it("handles undef directive", () => {
        const code =
            "// #define TEMP\n" +
            "// #undef TEMP\n" +
            "// #ifdef TEMP\n" +
            "const shouldBeExcluded = true;\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: {} });
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(true);
    });

    it("handles CRLF line endings", () => {
        const code =
            "const a = 1;\r\n" +
            "// #ifdef DEBUG\r\n" +
            "console.log('debug');\r\n" +
            "// #endif\r\n" +
            "const b = 2;\r\n";

        const result = processSource(code, { definitions: {} });
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(true);
        expect(result.code.includes("const a = 1;")).equals(true);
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

        const result = processSource(code, { definitions: {}, removeExcluded: true });
        expect(result !== null).equals(true);
        // No //#: markers
        expect(result.code.includes("//#:")).equals(false);
        // No debug output
        expect(result.code.includes("console.log")).equals(false);
        // No directive lines
        expect(result.code.includes("// #ifdef")).equals(false);
        expect(result.code.includes("// #endif")).equals(false);
        // Non-excluded content is preserved
        expect(result.code.includes("const a = 1;")).equals(true);
        expect(result.code.includes("const b = 2;")).equals(true);
    });

    it("removes all directive lines even in defined blocks", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #else\n" +
            "const mode = 'production';\n" +
            "// #endif\n";

        // DEBUG defined → debug branch kept, else branch excluded
        const result = processSource(code, { definitions: { DEBUG: true }, removeExcluded: true });
        expect(result !== null).equals(true);
        expect(result.code.includes("const mode = 'debug';")).equals(true);
        expect(result.code.includes("const mode = 'production';")).equals(false);
        expect(result.code.includes("// #")).equals(false);
    });

    it("removes else branch content and all directive lines when ifdef is not defined", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const mode = 'debug';\n" +
            "// #else\n" +
            "const mode = 'production';\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: {}, removeExcluded: true });
        expect(result !== null).equals(true);
        expect(result.code.includes("const mode = 'debug';")).equals(false);
        expect(result.code.includes("const mode = 'production';")).equals(true);
        expect(result.code.includes("// #")).equals(false);
    });

    it("returns a valid source map in remove mode", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: {}, removeExcluded: true }, "/test/remove.ts");
        expect(result !== null).equals(true);
        expect(result.map !== null && result.map !== undefined).equals(true);
        expect(typeof result.map.mappings).equals("string");
    });

    it("produces no output for a file consisting only of an excluded block", () => {
        const code =
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: {}, removeExcluded: true });
        expect(result !== null).equals(true);
        expect(result.code.trim()).equals("");
    });

    it("handles multiple blocks — removes only excluded ones", () => {
        const code =
            "// #ifdef A\n" +
            "const a = 1;\n" +
            "// #endif\n" +
            "// #ifdef B\n" +
            "const b = 2;\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: { A: true }, removeExcluded: true });
        expect(result !== null).equals(true);
        expect(result.code.includes("const a = 1;")).equals(true);
        expect(result.code.includes("const b = 2;")).equals(false);
        expect(result.code.includes("// #")).equals(false);
    });

    it("handles nested blocks in remove mode", () => {
        const code =
            "// #ifdef OUTER\n" +
            "const outer = true;\n" +
            "// #ifdef INNER\n" +
            "const inner = true;\n" +
            "// #endif\n" +
            "// #endif\n";

        const result = processSource(code, { definitions: { OUTER: true }, removeExcluded: true });
        expect(result !== null).equals(true);
        expect(result.code.includes("const outer = true;")).equals(true);
        expect(result.code.includes("const inner = true;")).equals(false);
        expect(result.code.includes("// #")).equals(false);
    });

    it("preserves non-directive comments in remove mode", () => {
        const code =
            "// This is a regular comment\n" +
            "// #ifdef DEBUG\n" +
            "const x = 1;\n" +
            "// #endif\n" +
            "const y = 2; // inline comment\n";

        const result = processSource(code, { definitions: {}, removeExcluded: true });
        expect(result !== null).equals(true);
        expect(result.code.includes("// This is a regular comment")).equals(true);
        expect(result.code.includes("// inline comment")).equals(true);
        expect(result.code.includes("const y = 2;")).equals(true);
    });
});

// ---------------------------------------------------------------------------
// processSource – config file integration
// ---------------------------------------------------------------------------

describe("processSource - config file integration", () => {
    it("loads definitions from config and applies them", () => {
        const cfgFile = writeTempConfig({
            definitions: {
                release: { PRODUCTION: true }
            }
        });
        try {
            const code =
                "// #ifdef PRODUCTION\n" +
                "const isProduction = true;\n" +
                "// #endif\n" +
                "// #ifdef DEBUG\n" +
                "const isDebug = true;\n" +
                "// #endif\n";

            const result = processSource(code, {
                configFile: cfgFile,
                definitionGroups: "release"
            });
            expect(result !== null).equals(true);
            // DEBUG block commented out, PRODUCTION block kept
            expect(result.code.includes("const isProduction = true;")).equals(true);
            expect(result.code.includes("//#:")).equals(true);
        } finally {
            removeTempFile(cfgFile);
        }
    });

    it("merges config file and direct definitions (direct wins)", () => {
        const cfgFile = writeTempConfig({
            definitions: {
                base: { LEVEL: 1 }
            }
        });
        try {
            const code =
                "// #if LEVEL > 1\n" +
                "const advanced = true;\n" +
                "// #endif\n";

            // Config says LEVEL=1, direct override says LEVEL=3
            const result = processSource(code, {
                configFile: cfgFile,
                definitionGroups: "base",
                definitions: { LEVEL: 3 }
            });
            // 3 > 1 is true → block kept → no changes
            expect(result).equals(null);
        } finally {
            removeTempFile(cfgFile);
        }
    });

    it("supports config file with JSON comments", () => {
        const tmpFile = path.join(os.tmpdir(), `rpp-comment-test-${Date.now()}.json`);
        const jsonWithComments = [
            "{",
            "  // This is a comment",
            "  \"definitions\": {",
            "    \"grp\": {",
            "      // Another comment",
            "      \"FLAG\": true",
            "    }",
            "  }",
            "}"
        ].join("\n");
        fs.writeFileSync(tmpFile, jsonWithComments, "utf-8");
        try {
            const ctx = buildContext({ configFile: tmpFile, definitionGroups: "grp" });
            expect(ctx.defs["FLAG"]).equals(true);
        } finally {
            removeTempFile(tmpFile);
        }
    });
});
