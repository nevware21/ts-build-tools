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
import { getGroupDefinitions } from "../../src/groupDefinitions";
import { IPreProcArgs } from "../../src/interfaces/IPreArgs";
import * as utils from "../../src/utils";

describe("getGroupDefinitions", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    const orgFindRepoRoot = utils.findRepoRoot;
    const orgLog = console.log;
    const orgError = console.error;
    let dir: string;
    let logs: string[];
    let errors: string[];

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-groups-"));
        logs = [];
        errors = [];
        console.log = (...args: any[]) => {
            logs.push(args.join(" "));
        };
        console.error = (...args: any[]) => {
            errors.push(args.join(" "));
        };
    });

    afterEach(() => {
        console.log = orgLog;
        console.error = orgError;
        (utils as any).findRepoRoot = orgFindRepoRoot;
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            // ignore
        }
    });

    function writeArgs(config: string, cfgRepoRoot: string): IPreProcArgs {
        fs.writeFileSync(path.join(dir, "preproc.json"), config);

        return {
            cwd: dir,
            preProcDef: path.join(dir, "preproc.json"),
            repoRoot: "",
            sourceGroup: "",
            definitionGroups: null,
            cfgRepoRoot: cfgRepoRoot,
            restoreOnly: false,
            globalContext: { defs: {} }
        };
    }

    function createArgs(cfgRepoRoot: string, configRepoRoot: string = "./ignored"): IPreProcArgs {
        return writeArgs([
            "// The groups",
            "{",
            configRepoRoot ? "    \"repoRoot\": \"" + configRepoRoot + "\"," : "",
            "    \"default\": { \"group\": \"g\", \"definition\": \"debug, test\", }, // the defaults",
            "    \"groups\": {",
            "        \"g\": [ \"./src\", \"./gen\", // the sources",
            "        ],",
            "        \"str\": \"./src\",",
            "    },",
            "    \"definitions\": {",
            "        \"debug\": { \"DEBUG\": true, }, // debug",
            "        \"test\": { \"LEVEL\": 2, // a value",
            "        },",
            "    },",
            "}",
            ""
        ].join("\r\n"), cfgRepoRoot);
    }

    it("reads a config file with comments after the trailing commas", () => {
        const args = createArgs(dir);
        expect(getGroupDefinitions(args)).to.deep.equal([ "./src", "./gen" ]);
        expect(args.sourceGroup).equals("g");
        expect(args.globalContext.defs).to.deep.equal({ DEBUG: true, LEVEL: 2 });
        expect(logs[0]).equals("Using: " + path.join(dir, "preproc.json"));
        expect(errors).to.deep.equal([]);
    });

    it("reads a relative config file from the working directory, not the current folder", () => {
        const args = createArgs(dir);
        args.preProcDef = "preproc.json";
        expect(path.resolve(process.cwd())).not.equals(path.resolve(dir));
        expect(getGroupDefinitions(args)).to.deep.equal([ "./src", "./gen" ]);
        expect(logs[0]).equals("Using: " + path.join(dir, "preproc.json"));

        args.preProcDef = "missing.json";
        expect(() => getGroupDefinitions(args)).throws("!!! Unable to locate group definitions [" + path.join(dir, "missing.json") + "]");
    });

    it("looks for the git repo from the working directory", () => {
        let paths: string[] = [];
        (utils as any).findRepoRoot = (thePath: string) => {
            paths.push(thePath);
            return dir;
        };

        const args = createArgs(null);
        getGroupDefinitions(args);
        expect(paths).to.deep.equal([ path.resolve(dir) ]);
        expect(args.repoRoot).equals(path.resolve(dir).replace(/\\/g, "/"));
    });

    it("reads a config file with block comments and // or a trailing comma inside a string", () => {
        const args = writeArgs([
            "/* The groups */",
            "{",
            "    \"homepage\": \"https://example.com/a\", // not used",
            "    \"default\": { \"group\": \"g,}\", /* the group */ \"definition\": \"d\" },",
            "    \"groups\": { \"g,}\": [ \"./src\" ] },",
            "    \"definitions\": { \"d\": { \"URL\": \"http://x//y\", } }",
            "}"
        ].join("\n"), dir);
        expect(getGroupDefinitions(args)).to.deep.equal([ "./src" ]);
        expect(args.globalContext.defs).to.deep.equal({ URL: "http://x//y" });
        expect(errors).to.deep.equal([]);
    });

    it("reads a config file that starts with a byte order mark", () => {
        const args = writeArgs("\uFEFF{ \"default\": { \"group\": \"g\", \"definition\": \"d\" }, \"groups\": { \"g\": [ \"./src\" ] }, \"definitions\": { \"d\": { \"A\": 1 } } }", dir);
        expect(getGroupDefinitions(args)).to.deep.equal([ "./src" ]);
        expect(args.globalContext.defs).to.deep.equal({ A: 1 });
    });

    it("throws an error with the file name for a config file that is not valid", () => {
        const args = writeArgs("{ \"groups\": { \"g\": [ \"./src\" ] ", dir);
        expect(() => getGroupDefinitions(args)).throws("!!! Invalid group definitions [" + path.join(dir, "preproc.json") + "] - ");
    });

    it("uses an absolute or relative -R repo root", () => {
        let args = createArgs(dir);
        getGroupDefinitions(args);
        expect(args.repoRoot).equals(path.resolve(dir).replace(/\\/g, "/"));

        args = createArgs("sub/root");
        getGroupDefinitions(args);
        expect(args.repoRoot).equals(path.resolve(dir, "sub/root").replace(/\\/g, "/"));
    });

    it("uses the -R folder, otherwise the git repo root, otherwise the repoRoot of the config file", () => {
        const gitRoot = path.join(dir, "git").replace(/\\/g, "/");
        let found: string = gitRoot;
        let calls: boolean[] = [];
        (utils as any).findRepoRoot = (thePath: string, quiet?: boolean) => {
            calls.push(!!quiet);
            return found;
        };

        // The git repo is not looked for when -R is passed
        let args = createArgs(dir, "");
        getGroupDefinitions(args);
        expect(args.repoRoot).equals(path.resolve(dir).replace(/\\/g, "/"));
        expect(calls).to.deep.equal([]);

        // It is looked for quietly when the config file has a repoRoot
        args = createArgs(null);
        getGroupDefinitions(args);
        expect(args.repoRoot).equals(path.resolve(gitRoot).replace(/\\/g, "/"));
        expect(calls).to.deep.equal([ true ]);

        found = null;
        args = createArgs(null);
        getGroupDefinitions(args);
        expect(args.repoRoot).equals(path.resolve(dir, "./ignored").replace(/\\/g, "/"));
        expect(calls).to.deep.equal([ true, true ]);

        args = createArgs(null, "");
        getGroupDefinitions(args);
        expect(args.repoRoot).equals(path.resolve(dir).replace(/\\/g, "/"));
        expect(calls).to.deep.equal([ true, true, false ]);
    });

    it("reports a source group or definition group that is not in the config file, once", () => {
        const cfg = path.join(dir, "preproc.json");
        const args = createArgs(dir);
        args.sourceGroup = "missing";
        args.definitionGroups = [ "debug", " nodefs ", "", "nodefs" ];
        expect(getGroupDefinitions(args)).to.deep.equal([]);
        expect(args.globalContext.defs).to.deep.equal({ DEBUG: true });
        expect(errors).to.deep.equal([
            "!!! Unable to locate the definition group [nodefs] in [" + cfg + "]",
            "!!! Unable to locate the source group [missing] in [" + cfg + "]"
        ]);
    });

    it("does not report the definition groups when only restoring, as they are not used", () => {
        const args = createArgs(dir);
        args.restoreOnly = true;
        args.definitionGroups = [ "x" ];
        expect(getGroupDefinitions(args)).to.deep.equal([ "./src", "./gen" ]);
        expect(errors).to.deep.equal([]);
    });

    it("does not use the names inherited from Object.prototype as groups", () => {
        const cfg = path.join(dir, "preproc.json");
        const args = createArgs(dir);
        args.sourceGroup = "constructor";
        args.definitionGroups = [ "toString" ];
        expect(getGroupDefinitions(args)).to.deep.equal([]);
        expect(args.globalContext.defs).to.deep.equal({});
        expect(errors).to.deep.equal([
            "!!! Unable to locate the definition group [toString] in [" + cfg + "]",
            "!!! Unable to locate the source group [constructor] in [" + cfg + "]"
        ]);
    });

    it("reports that no source group was passed when the config file has no default group", () => {
        const cfg = path.join(dir, "preproc.json");
        const args = writeArgs("{ \"groups\": { \"g\": [ \"./src\" ] } }", dir);
        expect(getGroupDefinitions(args)).to.deep.equal([]);
        expect(errors).to.deep.equal([ "!!! No source group was passed, and the group definitions [" + cfg + "] have no default group" ]);
    });

    it("reports the source group when no group definitions were passed (-C \"\")", () => {
        const args = createArgs(dir);
        args.preProcDef = "";
        expect(getGroupDefinitions(args)).to.deep.equal([]);
        args.sourceGroup = "g";
        expect(getGroupDefinitions(args)).to.deep.equal([]);
        expect(errors).to.deep.equal([
            "!!! No source group or group definitions were passed",
            "!!! Unable to locate the source group [g] (no group definitions were passed)"
        ]);
    });

    it("throws an error for a source group that is not an array of folder names", () => {
        const cfg = path.join(dir, "preproc.json");
        const args = createArgs(dir);
        args.sourceGroup = "str";
        expect(() => getGroupDefinitions(args)).throws("!!! The source group [str] must be an array of folder names in [" + cfg + "]");

        const args2 = writeArgs("{ \"groups\": { \"g\": [ \"./src\", 1 ], \"o\": { \"a\": \"./src\" } } }", dir);
        args2.sourceGroup = "g";
        expect(() => getGroupDefinitions(args2)).throws("!!! The source group [g] must be an array of folder names in [" + cfg + "]");
        args2.sourceGroup = "o";
        expect(() => getGroupDefinitions(args2)).throws("!!! The source group [o] must be an array of folder names in [" + cfg + "]");
    });

    it("has no folders for a source group without a value, as in earlier versions", () => {
        const args = writeArgs("{ \"groups\": { \"n\": null, \"f\": false, \"e\": \"\", \"a\": [] } }", dir);
        [ "n", "f", "e", "a" ].forEach((group) => {
            args.sourceGroup = group;
            expect(getGroupDefinitions(args), group).to.deep.equal([]);
        });
        expect(errors).to.deep.equal([]);
    });

    it("throws an error for a config file that is not an object", () => {
        [ "null", "1", "\"text\"", "[]" ].forEach((text) => {
            const args = writeArgs(text, dir);
            expect(() => getGroupDefinitions(args), text).throws("!!! Invalid group definitions [" + path.join(dir, "preproc.json") + "] - it is not an object");
        });
    });

    it("throws an error for a repoRoot that is not a string, when it is used", () => {
        const cfg = path.join(dir, "preproc.json");
        let found: string = null;
        (utils as any).findRepoRoot = () => found;
        const config = "{ \"repoRoot\": 5, \"default\": { \"group\": \"g\" }, \"groups\": { \"g\": [ \"./src\" ] } }";
        expect(() => getGroupDefinitions(writeArgs(config, null))).throws("!!! Invalid group definitions [" + cfg + "] - the repoRoot is not a string");

        // It is not used with -R, or inside a git repo
        expect(getGroupDefinitions(writeArgs(config, dir))).to.deep.equal([ "./src" ]);
        found = dir;
        expect(getGroupDefinitions(writeArgs(config, null))).to.deep.equal([ "./src" ]);
    });

    it("throws an error for a repo root that is a file", () => {
        const cfg = path.join(dir, "preproc.json");
        const args = createArgs(cfg);
        expect(() => getGroupDefinitions(args)).throws("!!! The repo root [" + path.resolve(cfg).replace(/\\/g, "/") + "] is not a folder");
    });

    it("throws an error for a config file that does not exist", () => {
        const args = createArgs(dir);
        args.preProcDef = path.join(dir, "missing.json");
        expect(() => getGroupDefinitions(args)).throws("Unable to locate group definitions [" + path.join(dir, "missing.json") + "]");
    });
});
