/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as cp from "child_process";
import * as fs from "fs";
import * as path from "path";
import { expect } from "@nevware21/tripwire";
import { normalizeCoverageKeys } from "../../src/utils";

describe("normalizeCoverageKeys", () => {
    it("should return an empty object for an empty input", () => {
        expect(normalizeCoverageKeys({})).deep.equals({});
    });

    it("should leave forward-slash keys unchanged", () => {
        const input = {
            "D:/project/src/foo.ts": { path: "D:/project/src/foo.ts", s: {}, b: {}, f: {}, fnMap: {}, statementMap: {}, branchMap: {} }
        };
        const result = normalizeCoverageKeys(input);
        expect(Object.keys(result)).deep.equals(["D:/project/src/foo.ts"]);
        expect(result["D:/project/src/foo.ts"].path).equals("D:/project/src/foo.ts");
    });

    it("should convert backslash keys to forward slashes", () => {
        const input = {
            "D:\\project\\src\\foo.ts": { path: "D:\\project\\src\\foo.ts", s: {}, b: {}, f: {}, fnMap: {}, statementMap: {}, branchMap: {} }
        };
        const result = normalizeCoverageKeys(input);
        expect(Object.keys(result)).deep.equals(["D:/project/src/foo.ts"]);
        expect(result["D:/project/src/foo.ts"].path).equals("D:/project/src/foo.ts");
    });

    it("should normalize both backslash and forward-slash entries to the same key", () => {
        // Simulate nyc (backslash) + karma-typescript (forward-slash) for the same file
        const input = {
            "D:\\project\\src\\foo.ts": { path: "D:\\project\\src\\foo.ts", s: { "0": 1 }, b: {}, f: {}, fnMap: {}, statementMap: {}, branchMap: {} },
            "D:/project/src/foo.ts": { path: "D:/project/src/foo.ts", s: { "0": 2 }, b: {}, f: {}, fnMap: {}, statementMap: {}, branchMap: {} }
        };
        const result = normalizeCoverageKeys(input);
        const keys = Object.keys(result);
        expect(keys).deep.equals(["D:/project/src/foo.ts"]);
        expect(result["D:/project/src/foo.ts"].path).equals("D:/project/src/foo.ts");
        expect(result["D:/project/src/foo.ts"].s).deep.equals({ "0": 2 });
    });

    it("should not modify entries without a path property", () => {
        const input = {
            "D:\\project\\src\\foo.ts": { s: {}, b: {}, f: {}, fnMap: {}, statementMap: {}, branchMap: {} }
        };
        const result = normalizeCoverageKeys(input);
        expect(Object.keys(result)).deep.equals(["D:/project/src/foo.ts"]);
        expect(result["D:/project/src/foo.ts"].path).equals(undefined);
    });
});

describe("merge-coverage CLI", () => {
    // The built script, as it is published
    const BIN = path.resolve(__dirname, "../../dist/bin/merge-coverage.js");

    // The files of the tests are in the build folder of the package, which is not in git
    const BUILD = path.resolve(__dirname, "../../build");
    let dir: string;

    beforeEach(() => {
        expect(fs.existsSync(BIN), "Build the package first: " + BIN).equals(true);
        fs.mkdirSync(BUILD, { recursive: true });
        dir = fs.mkdtempSync(path.join(BUILD, "cov [1] (a) {b}-"));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    function fileCoverage(file: string) {
        return {
            [file]: {
                path: file,
                statementMap: { "0": { start: { line: 1, column: 0 }, end: { line: 1, column: 12 } } },
                fnMap: {},
                branchMap: {},
                s: { "0": 1 },
                f: {},
                b: {}
            }
        };
    }

    // Writes the coverage file of a source file into a folder of the coverage root, returning the name that
    // the source file has in the merged file
    function addCoverage(root: string, folder: string, name: string): string {
        const src = path.join(dir, "src", name + ".js");
        fs.mkdirSync(path.dirname(src), { recursive: true });
        fs.writeFileSync(src, "const x = 1;\n");
        fs.mkdirSync(path.join(root, folder), { recursive: true });
        fs.writeFileSync(path.join(root, folder, "coverage-final.json"), JSON.stringify(fileCoverage(src)));
        return src.replace(/\\/g, "/");
    }

    function run(coverageRoot: string): string {
        return cp.execFileSync(process.execPath, [ BIN, "-c", coverageRoot ], { cwd: dir, encoding: "utf8", stdio: [ "ignore", "pipe", "pipe" ], timeout: 30000 });
    }

    // Returns the names of the source files in the merged file
    function getMerged(root: string): string[] {
        return Object.keys(JSON.parse(fs.readFileSync(path.join(root, "coverage-final.json"), "utf8"))).sort();
    }

    it("merges the coverage files of a coverage root whose path has glob characters, or backslashes on Windows", function () {
        this.timeout(60000);

        // With the separators of the platform (backslashes on Windows)
        const root = path.join(dir, "coverage");
        const files = [ "a", "b" ].map((name) => addCoverage(root, name, name)).sort();
        expect(run(root)).contains("Found 2 coverage files to merge:");
        expect(getMerged(root)).deep.equals(files);

        // Also with a separator at the end, without merging the merged file again
        const output = run(root + path.sep);
        expect(output).contains("Found 2 coverage files to merge:");
        expect(output).not.contains("coverage//");
        expect(output).contains("Merged coverage generated in " + root + "/report\n");
        expect(getMerged(root)).deep.equals(files);
    });

    it("only skips the files with \"report\" in their path below the coverage root", function () {
        this.timeout(60000);

        // The path of the coverage root also has it
        const root = path.join(dir, "my-reports/coverage");
        const files = [ "a", "b" ].map((name) => addCoverage(root, name, name)).sort();
        addCoverage(root, "report", "c");
        addCoverage(root, "unit/html-report", "d");

        [ root, "my-reports/coverage", "./my-reports/coverage/" ].forEach((coverageRoot) => {
            const output = run(coverageRoot);
            expect(output, coverageRoot).contains("Found 2 coverage files to merge:");
            expect(output, coverageRoot).contains("my-reports/coverage/a/coverage-final.json");
            expect(getMerged(root), coverageRoot).deep.equals(files);
        });
    });

    it("only skips the coverage file of a folder below the coverage root when its name is coverage", function () {
        this.timeout(60000);

        // The names of the other folders only end with it
        const root = path.join(dir, "coverage");
        const files = [ "node-coverage", "web_coverage", "pkg/mycoverage" ].map((name, idx) => addCoverage(root, name, "a" + idx)).sort();
        addCoverage(root, "coverage", "b");
        addCoverage(root, "pkg/coverage", "c");

        const output = run(root);
        expect(output).contains("Found 3 coverage files to merge:");
        expect(output).contains("/coverage/node-coverage/coverage-final.json");
        expect(getMerged(root)).deep.equals(files);
    });

    it("does not merge the merged file of an earlier run again, whatever the name of the coverage root", function () {
        this.timeout(60000);

        const getHits = (root: string, name: string) => JSON.parse(fs.readFileSync(path.join(root, "coverage-final.json"), "utf8"))[name].s["0"];
        [ "coverage", "results" ].forEach((name) => {
            const root = path.join(dir, name);
            const file = addCoverage(root, "unit", "a");
            for (let lp = 0; lp < 3; lp++) {
                expect(run(root), name).contains("Found 1 coverage files to merge:");
                expect(getHits(root, file), name).equals(1);
            }

            // The files that are no longer covered are not kept
            const other = addCoverage(root, "unit", "b");
            run(root);
            expect(getMerged(root), name).deep.equals([ other ]);
        });
    });

    it("keeps the coverage file of the coverage root when the only other files are skipped", function () {
        this.timeout(60000);

        const root = path.join(dir, "results");
        const file = addCoverage(root, "", "a");
        addCoverage(root, "pkg/coverage", "b");
        addCoverage(root, "report", "c");
        for (let lp = 0; lp < 2; lp++) {
            expect(run(root)).contains("Found 1 coverage files to merge:");
            expect(getMerged(root)).deep.equals([ file ]);
        }
    });

    it("uses the only coverage file of a coverage root whose name only contains coverage", function () {
        this.timeout(60000);

        [ "xx-coverage", "coverage-root" ].forEach((name) => {
            const file = addCoverage(path.join(dir, name), "", "a");
            expect(run(path.join(dir, name)), name).contains("Found 1 coverage files to merge:");
            expect(getMerged(path.join(dir, name)), name).deep.equals([ file ]);
        });

        // It is not merged again with another one, and one in a coverage folder below the root is still skipped
        const root = path.join(dir, "xx-coverage");
        const file = addCoverage(root, "pkg", "b");
        addCoverage(root, "pkg/coverage", "c");
        expect(run(root)).contains("Found 1 coverage files to merge:");
        expect(getMerged(root)).deep.equals([ file ]);
    });

    // Writes a coverage file with the coverage of source files that have these paths
    function writeCoverage(file: string, sources: string[]) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(Object.assign({}, ...sources.map(fileCoverage))));
    }

    // Returns the paths of all the files in a folder, with forward slashes
    function getFiles(folder: string): string[] {
        return (fs.readdirSync(folder, { withFileTypes: true }) as fs.Dirent[]).reduce((files: string[], entry) => {
            const fullPath = path.join(folder, entry.name);
            return files.concat(entry.isDirectory() ? getFiles(fullPath) : fullPath.replace(/\\/g, "/"));
        }, []);
    }

    it("writes the page of a source file with a \"..\" in its path in the report folder", function () {
        this.timeout(60000);

        // As written by a tool that uses the paths relative to the current folder, for two packages
        const pkg = path.join(dir, "a/b/pkg");
        const sources = [ "../../lib/up.js", "src/in.js" ];
        sources.forEach((name, idx) => {
            fs.mkdirSync(path.dirname(path.join(pkg, name)), { recursive: true });
            fs.writeFileSync(path.join(pkg, name), "const source" + idx + " = 1;\n");
        });
        // Also a path that starts as an absolute one, and one with backslashes
        const others = [ "/x/../../../../evil1.js", "..\\..\\..\\evil2.js" ];
        writeCoverage(path.join(pkg, "coverage/unit/coverage-final.json"), sources.concat(others));

        const before = getFiles(dir);
        cp.execFileSync(process.execPath, [ BIN ], { cwd: pkg, encoding: "utf8", stdio: [ "ignore", "pipe", "pipe" ], timeout: 30000 });

        const root = path.join(pkg, "coverage").replace(/\\/g, "/") + "/";
        const pages = getFiles(dir).filter((file) => before.indexOf(file) === -1 && file.indexOf(root + "report/") !== 0);
        expect(pages).deep.equals([ root + "coverage-final.json" ]);

        // Each has its page, with its source, and the merged file still has the original paths
        const report = getFiles(path.join(root, "report"));
        sources.concat(others).forEach((name) => {
            const page = report.filter((file) => file.endsWith("/" + path.posix.basename(name.replace(/\\/g, "/")) + ".html"));
            expect(page.length, name + ": " + page).equals(1);
            if (sources.indexOf(name) !== -1) {
                expect(fs.readFileSync(page[0], "utf8"), name).contains("source" + sources.indexOf(name));
            }
        });
        expect(getMerged(root)).deep.equals(sources.concat(others).map((name) => name.replace(/\\/g, "/")).sort());
    });

    it("does not write a page to another drive or folder with the letter of a drive (on Windows)", function () {
        if (path.sep !== "\\") {
            this.skip();
        }

        this.timeout(60000);

        // The path of the page (without the "/x/" that both files have) starts with the letter of a drive, so it is
        // relative to the report folder, or to the current folder of that drive when it is another one
        const root = path.join(dir, "coverage");
        const name = path.parse(root).root.charAt(0) + ":../evil.js";
        writeCoverage(path.join(root, "unit/coverage-final.json"), [ "/x/ok.js", "/x/" + name ]);

        const before = getFiles(dir);
        const result = cp.spawnSync(process.execPath, [ BIN, "-c", root ], { cwd: dir, encoding: "utf8", timeout: 30000 });
        const written = getFiles(dir).filter((file) => before.indexOf(file) === -1 && file.indexOf("/coverage/report/") === -1);
        expect(written, result.stdout).deep.equals([]);
        expect(result.status, result.stdout).equals(2);
        expect(result.stderr).contains("is not in the report folder [" + root + "/report]");
    });

    it("does not write anything when there are no coverage files to merge", function () {
        this.timeout(60000);

        // The only one is that of the coverage root, which is skipped as it is the merged file
        const root = path.join(dir, "coverage");
        addCoverage(root, "", "a");
        const before = fs.readFileSync(path.join(root, "coverage-final.json"), "utf8");
        const result = cp.spawnSync(process.execPath, [ BIN, "-c", root ], { cwd: dir, encoding: "utf8", timeout: 30000 });
        expect(result.status, result.stderr).equals(0);
        expect(result.stderr).contains("!!! No coverage files to merge in [" + root + "]");
        expect(fs.readFileSync(path.join(root, "coverage-final.json"), "utf8")).equals(before);
        expect(fs.readdirSync(root)).deep.equals([ "coverage-final.json" ]);

        // Also when the path of the coverage root does not end with its name (Linux and macOS only accept
        // the ".." when the folder before it exists)
        fs.mkdirSync(path.join(root, "unit"));
        [ [ root, "." ], [ root, "./" ], [ dir, "coverage/." ], [ dir, "coverage/unit/.." ] ].forEach(([ cwd, coverageRoot ]) => {
            const output = cp.execFileSync(process.execPath, [ BIN, "-c", coverageRoot ], { cwd, encoding: "utf8", stdio: [ "ignore", "pipe", "pipe" ], timeout: 30000 });
            expect(output, coverageRoot).contains("Found 0 coverage files to merge:");
            expect(fs.readdirSync(root), coverageRoot).deep.equals([ "coverage-final.json", "unit" ]);
        });

        // Nor for an empty folder
        const empty = path.join(dir, "empty");
        fs.mkdirSync(empty);
        run(empty);
        expect(fs.readdirSync(empty)).deep.equals([]);
    });

    it("reports the name of a coverage file that cannot be merged, and does not write anything", function () {
        this.timeout(60000);

        const root = path.join(dir, "coverage");
        addCoverage(root, "a", "a");
        addCoverage(root, "c", "c");
        const file = path.join(root, "b/coverage-final.json");
        fs.mkdirSync(path.dirname(file));

        // Empty, not completely written, not an object, and not the coverage of a file
        [ "", "{ \"/a/b.js\": { \"path\": \"/a", "null", "{ \"/a/b.js\": { \"path\": 1 } }" ].forEach((text) => {
            fs.writeFileSync(file, text);
            const result = cp.spawnSync(process.execPath, [ BIN, "-c", "coverage" ], { cwd: dir, encoding: "utf8", timeout: 30000 });
            expect(result.status, text + ": " + result.stdout).equals(2);
            expect(result.stderr, text).contains("!!! Unable to merge the coverage file [coverage/b/coverage-final.json] - ");
            expect(fs.readdirSync(root).sort(), text).deep.equals([ "a", "b", "c" ]);
        });
    });

    it("reports a coverage root that is not a folder", function () {
        this.timeout(60000);

        const root = path.join(dir, "results");
        addCoverage(root, "", "a");
        const file = path.join(root, "coverage-final.json");
        const before = fs.readFileSync(file, "utf8");
        const result = cp.spawnSync(process.execPath, [ BIN, "-c", file ], { cwd: dir, encoding: "utf8", timeout: 30000 });
        expect(result.status, result.stdout).equals(2);
        expect(result.stderr).contains("!!! The coverage root [" + file + "] is not a folder");
        expect(fs.readFileSync(file, "utf8")).equals(before);
    });

    it("keeps the only coverage file of a coverage root that is not named coverage", function () {
        this.timeout(60000);

        // Written directly into the coverage root (such as by nyc with a --report-dir)
        const root = path.join(dir, "results");
        const file = addCoverage(root, "", "a");
        for (let lp = 0; lp < 2; lp++) {
            expect(run(root)).contains("Found 1 coverage files to merge:");
            expect(getMerged(root)).deep.equals([ file ]);
        }
    });
});
