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

// The tests run the built CLI
const CLI = path.resolve(__dirname, "../../dist/bin/publish-npm.js");

// Used in place of npm, so nothing is published: it logs its arguments, and writes what npm does with its loglevel, json and
// dry-run settings
const FAKE_NPM = `
const fs = require("fs");
const args = process.argv.slice(2);
if (args[0] === "--version") {
    console.log(process.env.FAKE_NPM_VERSION);
} else {
    fs.appendFileSync(process.env.FAKE_NPM_LOG, JSON.stringify(args) + "\\n");
    const stage = args[0] === "stage";
    const file = args[stage ? 2 : 1];
    if (!fs.existsSync(file)) {
        throw new Error("not found: " + file);
    }
    console.error("npm notice " + file);
    if (process.env.FAKE_NPM_FAIL && file.indexOf(process.env.FAKE_NPM_FAIL) !== -1) {
        console.error("npm error failed");
        process.exit(1);
    }
    const name = file.replace(/^.*\\//, "").replace(".tgz", "");
    const env = process.env;
    const dryRun = args.indexOf("--dry-run") !== -1 || env.npm_config_dry_run === "true";
    const loglevel = args.indexOf("--loglevel") !== -1 ? args[args.indexOf("--loglevel") + 1] : env.npm_config_loglevel;
    if (args.indexOf("--no-json") === -1 && env.npm_config_json === "true") {
        console.log(JSON.stringify({ id: name, stageId: stage && !dryRun ? "id-" + name : undefined }));
    } else if (loglevel !== "silent") {
        console.log("+ " + name + (stage ? (dryRun ? " (staged)" : " (staged with id id-" + name + ")") : ""));
    }
}
`;

describe("publish-npm CLI", function () {
    // Each npm command starts new processes, which is slow on some machines
    this.timeout(30000);

    let dir: string;
    let repo: string;
    let npmLog: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-npm-"));
        repo = path.join(dir, "repo");
        npmLog = path.join(dir, "npm.log");

        const bin = path.join(dir, "bin");
        fs.mkdirSync(bin);
        fs.writeFileSync(path.join(bin, "fake-npm.js"), FAKE_NPM);
        fs.writeFileSync(path.join(bin, "npm.cmd"), "@node \"%~dp0fake-npm.js\" %*\r\n");
        fs.writeFileSync(path.join(bin, "npm"), "#!/bin/sh\nexec node \"" + path.join(bin, "fake-npm.js").replace(/\\/g, "/") + "\" \"$@\"\n", { mode: 0o755 });

        // A repo without a publish-groups.json
        fs.mkdirSync(path.join(dir, "empty", ".git"), { recursive: true });

        fs.mkdirSync(repo);
        fs.writeFileSync(path.join(repo, "publish-groups.json"), JSON.stringify({
            repoRoot: ".",
            default: "all",
            groups: {
                all: [ "./lib/first", "./lib/second", "./third pkg" ],
                missing: [ "./lib/first", "./lib/missing" ],
                staged: { stage: true, tag: "next", packages: [ "./lib/second", "./lib/first" ] },
                notStaged: { stage: false, tag: "beta", packages: [ "./lib/first" ] },
                misspelled: { Stage: true, packages: [ "./lib/first" ] }
            }
        }));
        addPackage("lib/first", true);
        addPackage("lib/second", true);
        addPackage("third pkg", true);
        addPackage("lib/missing", false);
    });

    afterEach(() => {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            // ignore
        }
    });

    function addPackage(folder: string, packed: boolean) {
        const name = folder.replace(/^.*\//, "").replace(/ .*$/, "");
        fs.mkdirSync(path.join(repo, folder), { recursive: true });
        fs.writeFileSync(path.join(repo, folder, "package.json"), JSON.stringify({ name: "@test/" + name, version: "1.0.0" }));
        packed && fs.writeFileSync(path.join(repo, folder, "test-" + name + "-1.0.0.tgz"), "x");
    }

    function run(args: string[], fakeEnv: { [name: string]: string } = {}, cwd = repo) {
        const env: { [name: string]: string } = Object.assign({ }, process.env as any);

        // The settings and script name of the npm that runs these tests (such as npm run -s), and every other spelling of the
        // names that the test sets. Names are not case sensitive on Windows, where a child process only gets one of the
        // spellings, and Rush uppercases them (so "npm run rebuild" of rush passes NPM_LIFECYCLE_EVENT=rebuild to the tests)
        const fakeNames = Object.keys(fakeEnv).map((name) => name.toLowerCase());
        Object.keys(env).filter((name) => /^npm_config_(loglevel|json|dry_run|stage|test)$/i.test(name) || /^npm_lifecycle_/i.test(name) ||
            fakeNames.indexOf(name.toLowerCase()) !== -1).forEach((name) => delete env[name]);
        Object.assign(env, { FAKE_NPM_VERSION: "11.21.3", FAKE_NPM_LOG: npmLog }, fakeEnv);

        // Every spelling of the path, so the real npm is never used
        Object.keys(env).filter((name) => /^path$/i.test(name)).forEach((name) => {
            env[name] = path.join(dir, "bin") + path.delimiter + env[name];
        });

        fs.rmSync(npmLog, { force: true });
        const result = cp.spawnSync(process.execPath, [ CLI ].concat(args), { cwd, env, encoding: "utf8" });
        const commands = fs.existsSync(npmLog) ? fs.readFileSync(npmLog, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];

        return { status: result.status, stdout: result.stdout, stderr: result.stderr, commands };
    }

    it("publishes each package of the default group, in order, and shows the output of npm", () => {
        const result = run([]);
        expect(result.status, result.stderr).equals(0);
        expect(result.commands).to.deep.equal([
            [ "publish", "./lib/first/test-first-1.0.0.tgz", "--access", "public" ],
            [ "publish", "./lib/second/test-second-1.0.0.tgz", "--access", "public" ],
            [ "publish", "./third pkg/test-third-1.0.0.tgz", "--access", "public" ]
        ]);
        expect(result.stdout).contains("+ test-first-1.0.0");
        expect(result.stderr).contains("npm notice ./lib/first/test-first-1.0.0.tgz");
        expect(result.stdout).not.contains("npm stage approve");
    });

    it("publishes with an npm version that doesn't support staging", () => {
        const result = run([ "all", "-test" ], { FAKE_NPM_VERSION: "8.19.4" });
        expect(result.status, result.stderr).equals(0);
        expect(result.commands.length).equals(3);
        expect(result.commands[0]).to.deep.equal([ "publish", "./lib/first/test-first-1.0.0.tgz", "--access", "public", "--dry-run" ]);
    });

    it("stages each package and lists how to approve them, in order", () => {
        const result = run([ "-stage", "-tag", "next" ]);
        expect(result.status, result.stderr).equals(0);
        expect(result.commands).to.deep.equal([
            [ "stage", "publish", "./lib/first/test-first-1.0.0.tgz", "--access", "public", "--loglevel", "notice", "--no-json", "--tag", "next" ],
            [ "stage", "publish", "./lib/second/test-second-1.0.0.tgz", "--access", "public", "--loglevel", "notice", "--no-json", "--tag", "next" ],
            [ "stage", "publish", "./third pkg/test-third-1.0.0.tgz", "--access", "public", "--loglevel", "notice", "--no-json", "--tag", "next" ]
        ]);
        expect(result.stdout).contains("+ test-first-1.0.0 (staged with id id-test-first-1.0.0)");
        expect(result.stdout).contains("Staged 3 package(s)");
        expect(result.stdout.match(/npm stage approve \S+/g)).to.deep.equal([
            "npm stage approve id-test-first-1.0.0",
            "npm stage approve id-test-second-1.0.0",
            "npm stage approve id-test-third-1.0.0"
        ]);
    });

    it("does not list anything to approve for a dry run", () => {
        const result = run([ "-stage", "-test" ]);
        expect(result.status, result.stderr).equals(0);
        expect(result.commands.length).equals(3);
        expect(result.commands[0]).to.deep.equal([ "stage", "publish", "./lib/first/test-first-1.0.0.tgz", "--access", "public", "--loglevel", "notice", "--no-json", "--dry-run" ]);
        expect(result.stdout).contains("+ test-first-1.0.0 (staged)");
        expect(result.stdout).not.contains("npm stage approve");
    });

    // Such as for "npm run -s" and "npm run --json", which npm passes on to the npm commands of the script
    [ { npm_config_loglevel: "silent" }, { npm_config_json: "true" } ].forEach((config: { [name: string]: string }) => {
        it("lists how to approve the staged packages with " + JSON.stringify(config), () => {
            const result = run([ "staged" ], config);
            expect(result.status, result.stderr).equals(0);
            expect(result.commands.length).equals(2);
            expect(result.stdout).contains("Staged 2 package(s)");
            expect(result.stdout.match(/npm stage approve \S+/g)).to.deep.equal([
                "npm stage approve id-test-second-1.0.0",
                "npm stage approve id-test-first-1.0.0"
            ]);
        });

        it("does not list anything to approve for a dry run of the npm configuration with " + JSON.stringify(config), () => {
            const result = run([ "staged" ], Object.assign({ npm_config_dry_run: "true" }, config));
            expect(result.status, result.stderr).equals(0);
            expect(result.commands.length).equals(2);
            expect(result.stdout).contains("+ test-first-1.0.0 (staged)");
            expect(result.stdout).not.contains("Staged 2 package(s)");
            expect(result.stdout).not.contains("npm stage approve");
        });
    });

    it("does not stage anything with an npm version that doesn't support it", () => {
        const result = run([ "-stage" ], { FAKE_NPM_VERSION: "10.9.9" });
        expect(result.status).equals(2);
        expect(result.stderr).contains("npm 10.9.9 doesn't support staged publishing, it needs npm 11.15.0 or later with Node.js 22.14.0 or later (this is Node.js " + process.version + ")");
        expect(result.commands.length).equals(0);
    });

    it("stages the packages of a group with its tag", () => {
        const result = run([ "staged" ]);
        expect(result.status, result.stderr).equals(0);
        expect(result.commands).to.deep.equal([
            [ "stage", "publish", "./lib/second/test-second-1.0.0.tgz", "--access", "public", "--loglevel", "notice", "--no-json", "--tag", "next" ],
            [ "stage", "publish", "./lib/first/test-first-1.0.0.tgz", "--access", "public", "--loglevel", "notice", "--no-json", "--tag", "next" ]
        ]);
        expect(result.stdout).contains("Staging [staged] packages => 2");
        expect(result.stdout).contains("Staged 2 package(s)");

        // The npm version is also checked for a group that is staged
        const oldNpm = run([ "staged" ], { FAKE_NPM_VERSION: "10.9.9" });
        expect(oldNpm.status).equals(2);
        expect(oldNpm.commands.length).equals(0);
    });

    it("publishes the packages of a group with stage set to false", () => {
        const result = run([ "notStaged" ], { FAKE_NPM_VERSION: "10.9.9" });
        expect(result.status, result.stderr).equals(0);
        expect(result.commands).to.deep.equal([ [ "publish", "./lib/first/test-first-1.0.0.tgz", "--access", "public", "--tag", "beta" ] ]);
        expect(result.stdout).contains("Publishing [notStaged] packages => 1");
    });

    it("does not publish the packages of a group with an unknown setting", () => {
        const result = run([ "misspelled" ]);
        expect(result.status).equals(2);
        expect(result.stderr).contains("!!! Invalid publish group [misspelled] - unknown setting [Stage]");
        expect(result.commands.length).equals(0);
    });

    it("stops when npm fails, and lists the packages that were already staged", () => {
        const result = run([ "-stage" ], { FAKE_NPM_FAIL: "second" });
        expect(result.status).equals(2);
        expect(result.stderr).contains("npm error failed");
        expect(result.commands.length).equals(2);
        expect(result.stdout).contains("Staged 1 package(s)");
        expect(result.stdout.match(/npm stage approve \S+/g)).to.deep.equal([ "npm stage approve id-test-first-1.0.0" ]);
    });

    it("does not publish any package when one is missing", () => {
        const result = run([ "missing" ]);
        expect(result.status).equals(2);
        expect(result.stderr).contains("!!! NPM Package not found");
        expect(result.commands.length).equals(0);
    });

    it("reports that there is no publish-groups.json", () => {
        const empty = path.join(dir, "empty");
        const result = run([], {}, empty);
        expect(result.status).equals(2);
        expect(result.stderr.match(/Unable to locate publish group definitions/g).length).equals(1);
        expect(result.stderr).contains(path.join("empty", "publish-groups.json") + "]");
        expect(result.stderr).not.contains("must be of type string");
        expect(result.commands.length).equals(0);
    });

    // Such as for "npm run npm-publish -stage", npm only passes the switches after a "--" to the script
    [ "stage", "test" ].forEach((name) => {
        it("does not publish when npm didn't pass the -" + name + " on", () => {
            const config: { [name: string]: string } = { npm_lifecycle_event: "npm-publish" };
            config["npm_config_" + name] = "true";

            const result = run([ "all" ], config);
            expect(result.status).equals(1);
            expect(result.stderr).contains("!!! npm didn't pass the -" + name + " on, add a -- before the switches, eg. npm run npm-publish -- -" + name + " all");
            expect(result.commands.length).equals(0);
        });
    });

    it("lists every switch that npm didn't pass on, with the other arguments", () => {
        const result = run([ "-tag", "next", "all" ], { npm_config_stage: "true", npm_config_test: "true", npm_lifecycle_event: "npm-publish" });
        expect(result.status).equals(1);
        expect(result.stderr).contains("!!! npm didn't pass the -stage -test on, add a -- before the switches, eg. npm run npm-publish -- -stage -test -tag next all");
        expect(result.commands.length).equals(0);

        // For npm exec publish-npm -test
        const exec = run([ "all" ], { npm_config_test: "true", npm_lifecycle_event: "npx" });
        expect(exec.status).equals(1);
        expect(exec.stderr).contains("eg. npm exec -- publish-npm -test all");
        expect(exec.commands.length).equals(0);
    });

    it("publishes when npm has a stage or test setting that is not a lost switch", () => {
        // Such as for "npm run deploy --stage=prod", or stage=prod in the .npmrc
        const result = run([ "all" ], { npm_config_stage: "prod", npm_config_test: "unit" });
        expect(result.status, result.stderr).equals(0);
        expect(result.commands.length).equals(3);
        expect(result.commands[0]).to.deep.equal([ "publish", "./lib/first/test-first-1.0.0.tgz", "--access", "public" ]);
    });

    it("does not publish the default group when the file of -C is missing", () => {
        const result = run([ "all", "-C" ]);
        expect(result.status).equals(1);
        expect(result.stderr).contains("!!! Missing file [undefined] for -C");
        expect(result.commands.length).equals(0);
    });

    it("does not publish when the stage or tag is not inside a group", () => {
        [ "stage", "Stage", "tag" ].forEach((name) => {
            const config: { [name: string]: any } = { repoRoot: ".", default: "all", groups: { all: [ "./lib/first" ] } };
            config[name] = name === "tag" ? "next" : true;
            fs.writeFileSync(path.join(repo, "custom.json"), JSON.stringify(config));

            const result = run([ "-C", "custom.json" ]);
            expect(result.status, name).equals(2);
            expect(result.stderr).contains("!!! Invalid publish group definitions [custom.json] - [" + name + "] must be inside a group");
            expect(result.commands.length, name).equals(0);

            // Also in the groups, where a group can have the name
            const inGroups: { [name: string]: any } = { repoRoot: ".", default: "all", groups: { all: [ "./lib/first" ] } };
            inGroups.groups[name] = config[name];
            fs.writeFileSync(path.join(repo, "custom.json"), JSON.stringify(inGroups));

            const groups = run([ "-C", "custom.json" ]);
            expect(groups.status, name).equals(2);
            expect(groups.stderr).contains("!!! Invalid publish group definitions [custom.json] - [groups." + name + "] must be inside a group");
            expect(groups.commands.length, name).equals(0);
        });

        const named = { repoRoot: ".", groups: { stage: [ "./lib/first" ], tag: { packages: [ "./lib/second" ] } } };
        fs.writeFileSync(path.join(repo, "custom.json"), JSON.stringify(named));
        [ "stage", "tag" ].forEach((name) => {
            const result = run([ "-C", "custom.json", name ]);
            expect(result.status, result.stderr).equals(0);
            expect(result.commands.length, name).equals(1);
        });
    });

    it("fails for a group that doesn't exist", () => {
        const result = run([ "-stage", "relase" ]);
        expect(result.status).equals(2);
        expect(result.stderr).contains("!!! Unknown publish group [relase], the groups are [all, missing, staged, notStaged, misspelled]");
        expect(result.commands.length).equals(0);

        // Nor without a default
        fs.writeFileSync(path.join(repo, "custom.json"), JSON.stringify({ repoRoot: ".", groups: { all: [ "./lib/first" ] } }));
        const noDefault = run([ "-C", "custom.json" ]);
        expect(noDefault.status).equals(2);
        expect(noDefault.stderr).contains("!!! Unknown publish group [], the groups are [all]");
        expect(noDefault.commands.length).equals(0);
    });

    it("writes the help for an invalid argument", () => {
        const result = run([ "-stage", "-tag" ]);
        expect(result.status).equals(1);
        expect(result.stderr).contains("!!! Missing or invalid tag [undefined] for -tag");
        [ " -stage ", " -tag <tag>", "npm 11 and later need one for a pre-release version, or one lower than the latest", " -test " ].forEach((text) => {
            expect(result.stdout).contains(text);
        });
        expect(result.commands.length).equals(0);
    });
});
