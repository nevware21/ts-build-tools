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
import { rollupPreProc } from "../../src/index";
import { isInFolders } from "../../src/processSource";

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

    it("transforms a matching file when a directive is present", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code =
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n";
        const result = callTransform(plugin, code, "/src/file.ts");
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(true);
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
            exclude: ["**/node_modules/**"]
        });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/node_modules/some-lib/file.ts");
        expect(result).equals(null);
    });

    it("applies remove mode when removeExcluded is true", () => {
        const plugin = rollupPreProc({ definitions: {}, removeExcluded: true });
        const code =
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n" +
            "const x = 1;\n";
        const result = callTransform(plugin, code, "/src/file.ts");
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(false);
        expect(result.code.includes("console.log")).equals(false);
        expect(result.code.includes("// #ifdef")).equals(false);
        expect(result.code.includes("const x = 1;")).equals(true);
    });

    it("returns a source map with the file id as source", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callTransform(plugin, code, "/src/my-file.ts");
        expect(result !== null).equals(true);
        expect(result.map.sources[0]).equals("/src/my-file.ts");
    });

    it("handles empty source without errors", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const result = callTransform(plugin, "", "/src/empty.ts");
        expect(result).equals(null);
    });
});

// ---------------------------------------------------------------------------
// renderChunk hook
// ---------------------------------------------------------------------------

describe("rollupPreProc - renderChunk hook", () => {
    function callRenderChunk(plugin: any, code: string, fileName: string) {
        const chunk = { fileName };
        return (plugin.renderChunk as Function).call({}, code, chunk, {});
    }

    it("returns null by default (processBundle defaults to false)", () => {
        const plugin = rollupPreProc({ definitions: {} });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callRenderChunk(plugin, code, "bundle.js");
        expect(result).equals(null);
    });

    it("processes the bundle when processBundle is true", () => {
        const plugin = rollupPreProc({ definitions: {}, processBundle: true });
        const code =
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n" +
            "const x = 1;\n";
        const result = callRenderChunk(plugin, code, "bundle.js");
        expect(result !== null).equals(true);
        expect(result.code.includes("//#:")).equals(true);
    });

    it("applies remove mode in bundle processing", () => {
        const plugin = rollupPreProc({
            definitions: {},
            processBundle: true,
            removeExcluded: true
        });
        const code =
            "// #ifdef DEBUG\n" +
            "console.log('debug');\n" +
            "// #endif\n" +
            "const x = 1;\n";
        const result = callRenderChunk(plugin, code, "bundle.js");
        expect(result !== null).equals(true);
        expect(result.code.includes("console.log")).equals(false);
        expect(result.code.includes("// #ifdef")).equals(false);
        expect(result.code.includes("const x = 1;")).equals(true);
    });

    it("uses chunk.fileName as the source map source", () => {
        const plugin = rollupPreProc({ definitions: {}, processBundle: true });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
        const result = callRenderChunk(plugin, code, "output/bundle.js");
        expect(result !== null).equals(true);
        expect(result.map.sources[0]).equals("output/bundle.js");
    });

    it("can enable both processFiles and processBundle simultaneously", () => {
        const plugin = rollupPreProc({
            definitions: {},
            processFiles: true,
            processBundle: true
        });
        const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";

        // Both hooks should be active
        const transformResult = (plugin.transform as Function).call({}, code, "/src/f.ts");
        const chunkResult = (plugin.renderChunk as Function).call({}, code, { fileName: "b.js" }, {});

        expect(transformResult !== null).equals(true);
        expect(chunkResult !== null).equals(true);
    });
});

// ---------------------------------------------------------------------------
// sourceGroup filtering
// ---------------------------------------------------------------------------

describe("rollupPreProc - sourceGroup", () => {
    const code = "// #ifdef DEBUG\nconst x = 1;\n// #endif\n";
    let root: string;

    function writeConfig(dir: string, cfg: object): string {
        const cfgFile = path.join(dir, "preproc.json");
        fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2), "utf-8");
        return cfgFile;
    }

    function callTransform(plugin: any, id: string) {
        return (plugin.transform as Function).call({}, code, id);
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "rpp-sg-"));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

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

    it("resolves the group folders relative to the config's repoRoot (from cwd)", () => {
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
        fs.mkdirSync(path.join(root, ".git"));
        writeConfig(pkgDir, { groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: pkgDir, sourceGroup: "src" });

        expect(callTransform(plugin, path.join(root, "lib/src/a.ts")) !== null).equals(true);
        expect(callTransform(plugin, path.join(pkgDir, "lib/src/a.ts"))).equals(null);
    });

    it("processes all files when sourceGroup is not set (no fallback to default.group)", () => {
        writeConfig(root, { repoRoot: ".", default: { group: "src" }, groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root });

        expect(callTransform(plugin, path.join(root, "other/c.ts")) !== null).equals(true);
    });

    it("throws when sourceGroup is set without a configFile", () => {
        const plugin = rollupPreProc({ sourceGroup: "src" });

        expect(() => callTransform(plugin, path.join(root, "lib/src/a.ts"))).to.throw();
    });

    it("throws when the sourceGroup is not defined in the config file", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "missing" });

        expect(() => callTransform(plugin, path.join(root, "lib/src/a.ts"))).to.throw();
    });

    it("does not limit bundle processing (renderChunk)", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", processBundle: true });

        const result = (plugin.renderChunk as Function).call({}, code, { fileName: "bundle.js" }, {});
        expect(result !== null).equals(true);
    });

    it("re-reads the group folders at the start of each build", () => {
        writeConfig(root, { repoRoot: ".", groups: { src: [ "./lib/src" ] } });
        const plugin = rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src" });
        expect(callTransform(plugin, path.join(root, "tools/a.ts"))).equals(null);

        writeConfig(root, { repoRoot: ".", groups: { src: [ "./tools" ] } });
        // Still cached within the same build
        expect(callTransform(plugin, path.join(root, "tools/a.ts"))).equals(null);

        (plugin.buildStart as Function).call({}, {});
        expect(callTransform(plugin, path.join(root, "tools/a.ts")) !== null).equals(true);
    });
});

describe("isInFolders", () => {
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
    });

    it("returns false when there are no folders", () => {
        expect(isInFolders(path.join(base, "src/a.ts"), [])).equals(false);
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
