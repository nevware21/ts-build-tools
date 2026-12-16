/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as path from "path";
import { expect } from "@nevware21/tripwire";
import { INpmPublishArgs } from "../../src/interfaces/INpmPublishArgs";
import { getNpmCommand, getStageId, isStageSupported } from "../../src/npmCommand";

function createArgs(values: Partial<INpmPublishArgs> = {}): INpmPublishArgs {
    return Object.assign({ publishGroupDef: null, repoRoot: "", publishGroup: null, dryRun: "" } as INpmPublishArgs, values);
}

describe("npmCommand", () => {
    describe("getNpmCommand", () => {
        it("publishes the package file", () => {
            expect(getNpmCommand(createArgs(), "lib/a/a-1.0.0.tgz")).equals("npm publish \"./lib/a/a-1.0.0.tgz\" --access public");
        });

        it("stages the package file", () => {
            expect(getNpmCommand(createArgs({ stage: true }), "lib/a-1.0.0.tgz")).equals("npm stage publish \"./lib/a-1.0.0.tgz\" --access public --loglevel notice --no-json");
        });

        it("passes the tag and the dry run", () => {
            expect(getNpmCommand(createArgs({ tag: "next", dryRun: "--dry-run" }), "a.tgz")).equals("npm publish \"./a.tgz\" --access public --tag next --dry-run");
            expect(getNpmCommand(createArgs({ stage: true, tag: "next", dryRun: "--dry-run" }), "a.tgz"))
                .equals("npm stage publish \"./a.tgz\" --access public --loglevel notice --no-json --tag next --dry-run");
        });

        it("only adds the ./ to a relative path without one, and uses forward slashes", () => {
            const absolute = path.resolve("lib/a.tgz");
            expect(getNpmCommand(createArgs(), "lib\\my pkg\\a.tgz")).equals("npm publish \"./lib/my pkg/a.tgz\" --access public");
            expect(getNpmCommand(createArgs(), "./lib/a.tgz")).equals("npm publish \"./lib/a.tgz\" --access public");
            expect(getNpmCommand(createArgs(), "..\\..\\lib\\a.tgz")).equals("npm publish \"../../lib/a.tgz\" --access public");
            expect(getNpmCommand(createArgs(), ".hidden/a.tgz")).equals("npm publish \"./.hidden/a.tgz\" --access public");
            expect(getNpmCommand(createArgs(), absolute)).equals("npm publish \"" + absolute.replace(/\\/g, "/") + "\" --access public");
        });
    });

    describe("isStageSupported", () => {
        it("needs npm 11.15.0 or later", () => {
            [ "11.15.0", "11.15.1\n", "11.21.3", "12.0.0", "12.2.2", "20.1.0" ].forEach((version) => {
                expect(isStageSupported(version), version).equals(true);
            });
            [ "11.14.9", "11.2.0", "10.9.9", "10.20.0", "8.19.4", "", "unknown", null as any ].forEach((version) => {
                expect(isStageSupported(version), String(version)).equals(false);
            });
        });
    });

    describe("getStageId", () => {
        it("returns the id that npm writes for a staged package", () => {
            expect(getStageId("+ @scope/name@1.0.0 (staged with id 0f8c-12ab)\n")).equals("0f8c-12ab");
        });

        it("returns null without an id", () => {
            [ "+ @scope/name@1.0.0 (staged)\n", "+ @scope/name@1.0.0\n", "", null as any ].forEach((text) => {
                expect(getStageId(text), String(text)).to.be.null();
            });
        });
    });
});
