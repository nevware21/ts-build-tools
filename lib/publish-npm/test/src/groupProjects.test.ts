/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { expect } from "@nevware21/tripwire";
import { getGroupProjects } from "../../src/groupProjects";
import { INpmPublishArgs } from "../../src/interfaces/INpmPublishArgs";
import { getNpmPackageName } from "../../src/npmPackageName";

describe("getGroupProjects", () => {

    beforeEach(() => {
    });

    afterEach(() => {
    });

    it("should find the default groups project when not specified", () => {
        let publishArgs: INpmPublishArgs = {
            publishGroupDef: null,
            repoRoot: null as any,
            publishGroup: null,         // use the default
            dryRun: ""
        };

        const result = getGroupProjects(publishArgs);

        expect(result).to.not.be.null();
        expect(result.length).equals(4);
        expect(result).deep.equals([
            "./lib/pre-proc",
            "./lib/coverage-tools",
            "./lib/publish-npm",
            "./lib/rollup-pre-proc"
        ]);
    });

    it("should find the return all groups", () => {
        let publishArgs: INpmPublishArgs = {
            publishGroupDef: null,
            repoRoot: null as any,
            publishGroup: "all",
            dryRun: ""
        };

        const result = getGroupProjects(publishArgs);

        expect(result).to.not.be.null();
        expect(result.length).equals(4);
        expect(result).deep.equals([
            "./lib/pre-proc",
            "./lib/coverage-tools",
            "./lib/publish-npm",
            "./lib/rollup-pre-proc"
        ]);
    });

    it("should fail when the group doesn't exist", () => {
        let publishArgs: INpmPublishArgs = {
            publishGroupDef: null,
            repoRoot: null as any,
            publishGroup: "missing",
            dryRun: ""
        };

        // The groups of the publish-groups.json of the repo
        expect(() => getGroupProjects(publishArgs)).to.throw(/^!!! Unknown publish group \[missing\], the groups are \[all, .*npmPublish.*\]$/);
    });

    it("should fail when the config file is not found", () => {
        let publishArgs: INpmPublishArgs = {
            publishGroupDef: "publish-missing.json",
            repoRoot: null as any,
            publishGroup: "all",
            dryRun: ""
        };

        expect(() => getGroupProjects(publishArgs)).to.throw();
    });

    it("should find the return all groups from the config file with no repo-root", () => {
        let publishArgs: INpmPublishArgs = {
            publishGroupDef: "./test/publish-groups-test.json",
            repoRoot: null as any,
            publishGroup: "all",
            dryRun: ""
        };

        const result = getGroupProjects(publishArgs);

        expect(result).to.not.be.null();
        expect(result.length).equals(3);
        expect(result).deep.equals([
            "./lib/pre-proc",
            "./lib/coverage-tools",
            "./lib/publish-npm"
        ]);

        expect(publishArgs.repoRoot).equals("../..");
    });

    it("should use an absolute repoRoot of the config file", () => {
        const repoRoot = path.resolve("../..");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-groups-"));
        try {
            const configFile = path.join(dir, "publish-groups.json");
            fs.writeFileSync(configFile, JSON.stringify({ repoRoot: repoRoot, groups: { preProc: [ "./lib/pre-proc" ] } }));

            let publishArgs: INpmPublishArgs = {
                publishGroupDef: configFile,
                repoRoot: null as any,
                publishGroup: "preProc",
                dryRun: ""
            };

            expect(getGroupProjects(publishArgs)).deep.equals([ "./lib/pre-proc" ]);

            // Relative to the current folder (rather than the absolute path added to it)
            expect(publishArgs.repoRoot).equals("../..");
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it("should read a config file and a package.json that start with a byte order mark", () => {
        // In the build folder of the package, which is not in git
        const buildDir = path.resolve(__dirname, "../../build");
        fs.mkdirSync(buildDir, { recursive: true });
        const dir = fs.mkdtempSync(path.join(buildDir, "publish-bom-"));
        try {
            const configFile = path.join(dir, "publish-groups.json");
            [ "\uFEFF", "\uFEFF// A comment\n", "\uFEFF\n" ].forEach((start) => {
                fs.writeFileSync(configFile, start + "{ \"groups\": { \"preProc\": [ \"./lib/pre-proc\", ] } }");
                expect(getGroupProjects({ publishGroupDef: configFile, repoRoot: "../..", publishGroup: "preProc", dryRun: "" })).deep.equals([ "./lib/pre-proc" ]);
            });

            const packageFile = path.join(dir, "package.json");
            fs.writeFileSync(packageFile, "\uFEFF{ \"name\": \"@scope/name\", \"version\": \"1.2.3\" }");
            expect(getNpmPackageName(packageFile)).equals("scope-name-1.2.3.tgz");
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    describe("a group with settings", () => {
        function getGroup(publishGroup: string, values: Partial<INpmPublishArgs> = {}) {
            const publishArgs: INpmPublishArgs = Object.assign({
                publishGroupDef: "./test/publish-groups-test.json",
                repoRoot: null as any,
                publishGroup: publishGroup,
                dryRun: ""
            } as INpmPublishArgs, values);

            return { packages: getGroupProjects(publishArgs), stage: publishArgs.stage, tag: publishArgs.tag };
        }

        it("should return the packages and use the stage and tag of the group", () => {
            expect(getGroup("staged")).deep.equals({
                packages: [ "./lib/pre-proc", "./lib/publish-npm" ],
                stage: true,
                tag: "next"
            });
        });

        it("should not stage the packages or set a tag when the group doesn't", () => {
            [ "npmPublish", "packagesOnly", "notStaged" ].forEach((name) => {
                const result = getGroup(name);
                expect(result.packages.length, name).equals(1);
                expect(!!result.stage, name).equals(false);
                expect(result.tag, name).to.be.undefined();
            });
        });

        it("should use the command line rather than the settings of the group", () => {
            expect(getGroup("staged", { tag: "beta" }).tag).equals("beta");
            expect(getGroup("notStaged", { stage: true }).stage).equals(true);
            expect(getGroup("npmPublish", { stage: true, tag: "beta" })).deep.equals({ packages: [ "./lib/publish-npm" ], stage: true, tag: "beta" });
        });

        it("should fail for an invalid group", () => {
            const invalid: { [name: string]: string } = {
                noPackages: "packages must be an array of folders",
                packageName: "packages must be an array of folders",
                textGroup: "packages must be an array of folders",
                nullGroup: "packages must be an array of folders",
                misspelled: "unknown setting [Stage]",
                textStage: "stage must be true or false",
                nullStage: "stage must be true or false",
                undefinedStage: "stage must be true or false",
                invalidTag: "invalid tag [a b]",
                emptyTag: "invalid tag []",
                numberTag: "invalid tag [1]"
            };
            Object.keys(invalid).forEach((name) => {
                let message = "";
                try {
                    // Also when the command line has the setting
                    getGroup(name, { stage: true, tag: "next" });
                } catch (err) {
                    message = err.message;
                }

                expect(message).equals("!!! Invalid publish group [" + name + "] - " + invalid[name]);
            });
        });
    });
});
