/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as cp from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { expect } from "@nevware21/tripwire";

// The tests run the built CLI, as the sources import globby (which is bundled into the CLI), an ES
// module that these tests cannot load
const CLI = path.resolve(__dirname, "../../dist/bin/ts-preproc.js");
const RESTORE_CLI = path.resolve(__dirname, "../../dist/bin/ts-preproc-restore.js");

const CODE = "//#ifdef DEBUG\ndebug();\n//#endif\n";
const EXCLUDED = "//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n";

describe("ts-preproc CLI", () => {
    let dir: string;
    let repo: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-cli-"));
        // The repo root has characters with a meaning in a glob pattern, also for "@(...)", and its
        // parent folder too (for a group folder that is outside of it)
        repo = path.join(dir, "pa (x)", "repo @(1) [2]");
    });

    afterEach(() => {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            // ignore
        }
    });

    function writeCode(folder: string) {
        fs.mkdirSync(path.join(repo, folder, "sub"), { recursive: true });
        fs.mkdirSync(path.join(repo, folder, ".hidden"));
        fs.writeFileSync(path.join(repo, folder, "a.ts"), CODE);
        fs.writeFileSync(path.join(repo, folder, "sub/b.ts"), CODE);
        fs.writeFileSync(path.join(repo, folder, ".hidden/c.ts"), CODE);
        fs.writeFileSync(path.join(repo, folder, ".d.ts"), CODE);
        fs.writeFileSync(path.join(repo, folder, "e.d.ts"), CODE);
        fs.writeFileSync(path.join(repo, folder, "d.js"), CODE);
    }

    function expectProcessed(folder: string, processed: boolean) {
        const expected = processed ? EXCLUDED : CODE;
        expect(fs.readFileSync(path.join(repo, folder, "a.ts"), "utf8"), folder).equals(expected);
        expect(fs.readFileSync(path.join(repo, folder, "sub/b.ts"), "utf8"), folder).equals(expected);
        expect(fs.readFileSync(path.join(repo, folder, "e.d.ts"), "utf8"), folder).equals(expected);

        // Not in a file or folder whose name starts with a ".", nor a .js file
        expect(fs.readFileSync(path.join(repo, folder, ".hidden/c.ts"), "utf8"), folder).equals(CODE);
        expect(fs.readFileSync(path.join(repo, folder, ".d.ts"), "utf8"), folder).equals(CODE);
        expect(fs.readFileSync(path.join(repo, folder, "d.js"), "utf8"), folder).equals(CODE);
    }

    /**
     * Runs the command (by default ts-preproc) with a config file that has the group folders, and
     * the extra arguments.
     */
    function runCli(groups: string[], extraArgs: string[] = [], bin = CLI) {
        expect(fs.existsSync(bin), "Build the package first: " + bin).equals(true);
        const cfg = path.join(repo, "preproc.json");
        fs.mkdirSync(repo, { recursive: true });
        fs.writeFileSync(cfg, JSON.stringify({
            default: { group: "g", definition: "d" },
            groups: { g: groups },
            definitions: { d: {} }
        }));

        return spawnCli([ bin, "-C", cfg, "-R", repo ].concat(extraArgs), dir);
    }

    /**
     * Runs node with the arguments in the folder.
     */
    function spawnCli(args: string[], cwd: string) {
        const result = cp.spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 15000 });

        // No output when node could not be started (see result.error)
        const stdout = result.stdout || "";
        const stderr = result.stderr || "";
        return {
            status: result.status,
            output: stdout + stderr + (result.error ? " " + result.error : ""),
            stdout,
            stderr,
            // The lines of stderr that start with "!!!"
            reports: stderr.split(/\r?\n/).filter((line) => line.indexOf("!!!") === 0)
        };
    }

    it("processes the group folders whose path has characters with a meaning in a glob pattern", function () {
        this.timeout(20000);
        const folders = [ "a {b,c}", "d +(e)", "f [g]", "!h", "i" ];
        folders.forEach(writeCode);

        const result = runCli(folders.map((folder) => "./" + folder));
        expect(result.status, result.output).equals(0);
        expect(result.reports, result.output).to.deep.equal([]);
        folders.forEach((folder) => {
            expectProcessed(folder, true);
        });
    });

    it("processes the group folders that are glob patterns, and reports a group folder that is not found", function () {
        this.timeout(20000);
        [ "lib/x", "lib/y", "other/src", "lib/src", "b", "c", "{b,c}", "skipped", "../sib/p" ].forEach(writeCode);

        const result = runCli([ "./lib/*", "./{other,lib}/src", "./{b,c}", "./missing", "./nomatch/*", "../sib/*" ]);
        expect(result.status, result.output).equals(0);
        [ "lib/x", "lib/y", "other/src", "lib/src", "{b,c}", "../sib/p" ].forEach((folder) => {
            expectProcessed(folder, true);
        });

        // A folder that exists is used as is, rather than as a glob pattern
        expectProcessed("b", false);
        expectProcessed("c", false);
        expectProcessed("skipped", false);

        const root = repo.replace(/\\/g, "/");
        expect(result.reports, result.output).to.deep.equal([
            "!!! Unable to locate the group folder [" + root + "/missing]",
            "!!! Unable to locate the group folder [" + root + "/nomatch/*] (as a glob pattern, it matches no folders with .ts files)"
        ]);
    });

    it("does not match a group folder that starts with \"!\" as a negative pattern", function () {
        this.timeout(20000);
        [ "!h/x", "src" ].forEach(writeCode);
        fs.writeFileSync(path.join(repo, "top.ts"), CODE);

        const result = runCli([ "./!h/*", "./!missing", "!other" ]);
        expect(result.status, result.output).equals(0);
        expectProcessed("!h/x", true);

        // A negative pattern would match all the other files
        expectProcessed("src", false);
        expect(fs.readFileSync(path.join(repo, "top.ts"), "utf8")).equals(CODE);

        const root = repo.replace(/\\/g, "/");
        expect(result.reports, result.output).to.deep.equal([
            "!!! Unable to locate the group folder [" + root + "/!missing]",
            "!!! Unable to locate the group folder [" + root + "/!other]"
        ]);
    });

    it("appends a group folder with a drive letter (or a leading \"/\") to the repo root", function () {
        this.timeout(20000);
        // An absolute folder whose path has no characters with a meaning in a glob pattern (unlike
        // the repo root), so it would be matched as a pattern
        [ "../../abs", "src" ].forEach(writeCode);
        const absFolder = path.join(dir, "abs").replace(/\\/g, "/");

        // On Windows, "C:src" is relative to the current folder of drive C:, which is the repo root
        // when it is on that drive (as it is passed as the cwd), so it would match its "src" folder;
        // elsewhere "C:src" is a folder name (and "C:sr*" a glob pattern)
        const isWin = /^[a-z]:/i.test(dir);
        const drive = isWin ? dir.substring(0, 2) : "C:";

        const result = runCli([ absFolder, drive + "src", drive + "sr*" ]);
        expect(result.status, result.output).equals(0);
        expectProcessed("../../abs", false);
        expectProcessed("src", false);

        const root = repo.replace(/\\/g, "/");
        expect(result.reports, result.output).to.deep.equal([
            "!!! Unable to locate the group folder [" + root + (absFolder.charAt(0) === "/" ? "" : "/") + absFolder + "]",
            "!!! Unable to locate the group folder [" + root + "/" + drive + "src]",
            "!!! Unable to locate the group folder [" + root + "/" + drive + "sr*]" + (isWin ? "" : " (as a glob pattern, it matches no folders with .ts files)")
        ]);
    });

    it("restores the files with the ts-preproc-restore command, without excluding any code", function () {
        this.timeout(20000);
        writeCode("src");
        // As an earlier run left them
        fs.writeFileSync(path.join(repo, "src/a.ts"), EXCLUDED);
        fs.writeFileSync(path.join(repo, "src/sub/b.ts"), EXCLUDED);

        const result = runCli([ "./src" ], [], RESTORE_CLI);
        expect(result.status, result.output).equals(0);
        expect(result.reports, result.output).to.deep.equal([]);
        expectProcessed("src", false);
    });

    it("restores the files with the -restore switch, without excluding any code", function () {
        this.timeout(20000);
        writeCode("src");
        fs.writeFileSync(path.join(repo, "src/a.ts"), EXCLUDED);
        fs.writeFileSync(path.join(repo, "src/sub/b.ts"), EXCLUDED);

        const result = runCli([ "./src" ], [ "-restore" ]);
        expect(result.status, result.output).equals(0);
        expect(result.reports, result.output).to.deep.equal([]);
        expect(result.stdout, result.output).contains(" - Restoring File(s)");
        expectProcessed("src", false);
    });

    it("defines the names of the -D switches", function () {
        this.timeout(20000);
        writeCode("src");
        fs.writeFileSync(path.join(repo, "src/a.ts"), EXCLUDED);
        fs.writeFileSync(path.join(repo, "src/sub/b.ts"), "//#ifdef OTHER\nother();\n//#endif\n");

        const result = runCli([ "./src" ], [ "-D", "DEBUG", "-D", "OTHER" ]);
        expect(result.status, result.output).equals(0);
        expect(result.reports, result.output).to.deep.equal([]);
        expect(result.stdout, result.output).contains(" - Defining DEBUG");

        // The code of both names is included (and restored)
        expect(fs.readFileSync(path.join(repo, "src/a.ts"), "utf8")).equals(CODE);
        expect(fs.readFileSync(path.join(repo, "src/sub/b.ts"), "utf8")).equals("//#ifdef OTHER\nother();\n//#endif\n");
        expect(fs.readFileSync(path.join(repo, "src/e.d.ts"), "utf8")).equals(CODE);
    });

    it("shows the help and exits with 1 for an unknown switch, without processing any files", function () {
        this.timeout(20000);
        writeCode("src");

        const result = runCli([ "./src" ], [ "-x" ]);
        expect(result.status, result.output).equals(1);
        expect(result.reports, result.output).to.deep.equal([ "!!! Unknown switch [-x] detected" ]);
        expect(result.stdout, result.output).contains(" -D <name>        - Define the named variable");
        expect(result.stdout, result.output).contains(" -restore         - Only restore the lines");
        expectProcessed("src", false);
    });

    it("shows the help and exits with 0 for -h and --help, without processing any files", function () {
        this.timeout(60000);
        writeCode("src");

        [ "-h", "--help" ].forEach((theSwitch) => {
            [ CLI, RESTORE_CLI ].forEach((bin) => {
                fs.writeFileSync(path.join(repo, "src/a.ts"), bin === CLI ? CODE : EXCLUDED);
                const result = runCli([ "./src" ], [ theSwitch ], bin);
                expect(result.status, result.output).equals(0);
                expect(result.stderr, result.output).equals("");
                expect(result.stdout, result.output).contains(path.basename(bin) + " [<definitions> [<group>]]");
                expect(result.stdout, result.output).contains(" -h               - Show this help, also --help");
                expect(fs.readFileSync(path.join(repo, "src/a.ts"), "utf8"), result.output).equals(bin === CLI ? CODE : EXCLUDED);
            });
        });
    });

    it("shows the help and exits with 1 for a switch without its value, without processing any files", function () {
        this.timeout(20000);
        writeCode("src");

        // As 0.1.5 ignored it, this processed the files with the default config file
        const result = runCli([ "./src" ], [ "-C" ]);
        expect(result.status, result.output).equals(1);
        expect(result.reports, result.output).to.deep.equal([ "!!! Missing the value of switch [-C]" ]);
        expect(result.stdout, result.output).contains("ts-preproc.js [<definitions> [<group>]]");
        expectProcessed("src", false);

        // Also when it is followed by another switch
        const followed = runCli([ "./src" ], [ "-C", "-D", "DEBUG" ]);
        expect(followed.status, followed.output).equals(1);
        expect(followed.reports, followed.output).to.deep.equal([ "!!! Missing the value of switch [-C]" ]);
        expectProcessed("src", false);
    });

    it("stops with an error for an invalid #if expression, after updating the files before it", function () {
        this.timeout(20000);
        writeCode("a");
        writeCode("b");
        writeCode("c");
        const invalid = "x();\n//#if A &&\ny();\n//#endif\n";
        fs.writeFileSync(path.join(repo, "b/a.ts"), invalid);

        const result = runCli([ "./a", "./b", "./c" ]);
        expect(result.status, result.output).equals(2);
        expect(result.stderr, result.output).contains(repo.replace(/\\/g, "/") + "/b/a.ts:2: Invalid #if expression [A &&]");
        expectProcessed("a", true);
        expect(fs.readFileSync(path.join(repo, "b/a.ts"), "utf8")).equals(invalid);

        // The group folders after it are not processed (the order of the files inside "b" depends on
        // the file system)
        expectProcessed("c", false);
    });

    it("reads ../pre-proc.json when no config file is passed", function () {
        this.timeout(20000);
        writeCode("src");
        fs.writeFileSync(path.join(dir, "pre-proc.json"), JSON.stringify({
            default: { group: "g", definition: "d" },
            groups: { g: [ "./src" ] },
            definitions: { d: {} }
        }));

        // The config file is relative to the current folder
        const pkg = path.join(dir, "pkg");
        fs.mkdirSync(pkg);
        const result = spawnCli([ CLI, "-r", repo ], pkg);
        expect(result.status, result.output).equals(0);
        expect(result.reports, result.output).to.deep.equal([]);
        expectProcessed("src", true);
    });

    it("stops with an error for a group folder that is a file", function () {
        this.timeout(20000);
        writeCode("src");

        const result = runCli([ "./src/a.ts", "./src" ]);
        expect(result.status, result.output).equals(2);
        expect(result.stderr, result.output).contains("!!! The group folder [" + repo.replace(/\\/g, "/") + "/src/a.ts] is not a folder");
        expectProcessed("src", false);
    });
});
