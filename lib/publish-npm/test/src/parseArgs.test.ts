/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { expect } from "@nevware21/tripwire";
import { parseArgs } from "../../src/parseArgs";
import { INpmPublishArgs } from "../../src/interfaces/INpmPublishArgs";


describe("parseArgs", () => {
    const npmNames = [ "npm_config_stage", "npm_config_test" ];
    let originalArgv: string[];
    let originalEnv: { [name: string]: string | undefined };

    // The messages that parseArgs writes to console.error, which the tests check (rather than writing
    // them to the output of the build)
    let errors: string[];
    let originalError: typeof console.error;

    beforeEach(() => {
        errors = [];
        originalError = console.error;
        console.error = (...args: any[]) => {
            errors.push(args.join(" "));
        };
        originalArgv = process.argv;
        process.argv = ["node", "script"];
        originalEnv = {};
        npmNames.forEach((name) => {
            originalEnv[name] = process.env[name];
            delete process.env[name];
        });
    });

    afterEach(() => {
        console.error = originalError;
        process.argv = originalArgv;
        npmNames.forEach((name) => {
            if (originalEnv[name] === undefined) {
                delete process.env[name];
            } else {
                process.env[name] = originalEnv[name];
            }
        });
    });

    it("test invalid number of arguments", () => {
        process.argv = [];
        const result = parseArgs();
        expect(result).to.be.null();
        expect(errors).deep.equals([ "!!! Invalid number of arguments -- 0" ]);
    });

    it("should return null if no arguments are provided", () => {
        const result = parseArgs();
        expect(result).deep.equals({
            publishGroupDef: null,
            repoRoot: "",
            publishGroup: null,
            dryRun: ""
        });
    });

    it("should set dryRun to '--dry-run' if '-test' argument is provided", () => {
        process.argv.push("-test");
        const result = parseArgs();
        expect(result).deep.equals({
            publishGroupDef: null,
            repoRoot: "",
            publishGroup: null,
            dryRun: "--dry-run"
        } as INpmPublishArgs);
    });

    it("should set publishGroup if a non-switch argument is provided", () => {
        process.argv.push("my-publish-group");
        const result = parseArgs();
        expect(result).deep.equals({
            publishGroupDef: null,
            repoRoot: "",
            publishGroup: "my-publish-group",
            dryRun: ""
        } as INpmPublishArgs);
    });

    it("should set publishGroupDef if '-C' argument is provided", () => {
        process.argv.push("-C", "../my-publish-group-def");
        const result = parseArgs();
        expect(result).deep.equals({
            publishGroupDef: "../my-publish-group-def",
            repoRoot: "",
            publishGroup: null,
            dryRun: ""
        } as INpmPublishArgs);
    });

    it("should return null if the file of '-C' is missing", () => {
        [ undefined, "", "-stage" ].forEach((file) => {
            [ "-C", "-c" ].forEach((name) => {
                process.argv = ["node", "script", "group", name].concat(file === undefined ? [] : [ file ]);
                expect(parseArgs(), name + " " + file).to.be.null();
            });
        });
        expect(errors).deep.equals([
            "!!! Missing file [undefined] for -C",
            "!!! Missing file [undefined] for -c",
            "!!! Missing file [] for -C",
            "!!! Missing file [] for -c",
            "!!! Missing file [-stage] for -C",
            "!!! Missing file [-stage] for -c"
        ]);
    });

    it("should return null if npm didn't pass a switch on", () => {
        [ "stage", "test" ].forEach((name) => {
            process.env["npm_config_" + name] = "true";
            expect(parseArgs(), name).to.be.null();

            // Not when the script also has it
            process.argv = ["node", "script", "-" + name];
            expect(parseArgs(), name).to.not.be.null();

            // A setting, such as for "npm run deploy --stage=prod", or stage=prod in the .npmrc
            process.argv = ["node", "script"];
            [ "false", "prod", "" ].forEach((value) => {
                process.env["npm_config_" + name] = value;
                expect(parseArgs(), name + "=" + value).to.not.be.null();
            });
            delete process.env["npm_config_" + name];
        });
        expect(errors.length).equals(2);
        expect(errors[0]).contains("!!! npm didn't pass the -stage on");
        expect(errors[1]).contains("!!! npm didn't pass the -test on");
    });

    it("should set stage if '-stage' argument is provided", () => {
        process.argv.push("-stage", "my-publish-group");
        const result = parseArgs();
        expect(result).deep.equals({
            publishGroupDef: null,
            repoRoot: "",
            publishGroup: "my-publish-group",
            dryRun: "",
            stage: true
        } as INpmPublishArgs);
    });

    it("should set tag if '-tag' argument is provided", () => {
        process.argv.push("-tag", "next-1.x", "my-publish-group");
        const result = parseArgs();
        expect(result).deep.equals({
            publishGroupDef: null,
            repoRoot: "",
            publishGroup: "my-publish-group",
            dryRun: "",
            tag: "next-1.x"
        } as INpmPublishArgs);
    });

    it("should return null if the tag is missing or invalid", () => {
        [ undefined, "", "-test", "a b", "next;ls", "$(ls)", "\"" ].forEach((tag) => {
            process.argv = ["node", "script", "-tag"].concat(tag === undefined ? [] : [ tag ]);
            expect(parseArgs(), String(tag)).to.be.null();
        });
        expect(errors).deep.equals([ "undefined", "", "-test", "a b", "next;ls", "$(ls)", "\"" ].map((tag) => "!!! Missing or invalid tag [" + tag + "] for -tag"));
    });

    it("should return null if an unknown switch is provided", () => {
        process.argv.push("-unknown");
        const result = parseArgs();
        expect(result).to.be.null();
        expect(errors).deep.equals([ "!!! Unknown switch [-unknown] detected" ]);
    });

    it("should return null if multiple non-switch arguments are provided", () => {
        process.argv.push("group1", "group2");
        const result = parseArgs();
        expect(result).to.be.null();
        expect(errors).deep.equals([ "!!! Invalid Argument [group2] detected" ]);
    });
});




























































