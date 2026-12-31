/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { expect } from "@nevware21/tripwire";
import { findPublishGroupsFile, findRepoRoot, removeComments, removeJsonTrailingComma } from "../../src/utils";

describe("utils", () => {
    it("should not trailing comma", () => {
        expect(removeJsonTrailingComma("hello,")).equals("hello,");
    });

    it("should remove trailing comma", () => {
        expect(removeJsonTrailingComma("hello, ")).equals("hello, ");
    });

    it("should remove trailing comma", () => {
        expect(removeJsonTrailingComma("{ \"hello\": \"darkness\", }")).equals("{ \"hello\": \"darkness\" }");
    });

    it("should keep a comma or a // that is inside a string", () => {
        const text = "{ \"repoRoot\": \"//server/share\", \"a\": \"b, ]\\\",}//\" }";
        expect(removeComments(text)).equals(text);
        expect(removeJsonTrailingComma(text)).equals(text);
        expect(removeComments("{ \"a\": \"http://b\", // \"c\"\n}")).equals("{ \"a\": \"http://b\",\n}");
        expect(removeJsonTrailingComma("[ \"a, ]\", \"b\", ]")).equals("[ \"a, ]\", \"b\" ]");
    });

    it("should keep a string without its last quote up to the end of the line, without searching it again from each quote", () => {
        expect(removeComments("[ \"a\\\" // b\n] // c")).equals("[ \"a\\\" // b\n]");
        expect(removeJsonTrailingComma("[ \"a\\\", ]\n, ]")).equals("[ \"a\\\", ]\n ]");

        // Takes many seconds when it is searched again
        const text = "[ \"" + new Array(50001).join("x\\\"");
        expect(removeComments(text) === text).equals(true);
        expect(removeJsonTrailingComma(text) === text).equals(true);
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test")).equals("hello");
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test\ndarkness")).equals("hello\ndarkness");
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test\ndarkness// test\n")).equals("hello\ndarkness");
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test\ndarkness// test\n// test\n")).equals("hello\ndarkness");
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test\ndarkness// test\n// test\n// test\n")).equals("hello\ndarkness");
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test \ndarkness// test\n// test\n// test\n// test\n")).equals("hello\ndarkness");
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test\ndarkness// test\n// test\n// test\n// test\n// test\n")).equals("hello\ndarkness");
    });

    it("should remove comments", () => {
        expect(removeComments("hello// test\ndarkness// test\n// test\n// test\n// test\n// test\n// test\n")).equals("hello\ndarkness");
    });

    it ("should remove leading comments", () => {
        expect(removeComments("// test\nhello")).equals("\nhello");

        // An empty comment does not remove the line that follows it
        expect(removeComments("[ //\n  \"./lib/a\",\n  //  \n  \"./lib/b\"\n]")).equals("[\n  \"./lib/a\",\n  \"./lib/b\"\n]");
    });

    it ("should remove leading comments", () => {
        expect(removeComments("// test\n// test\nhello")).equals("\nhello");
    });

    it ("should remove leading comments", () => {
        expect(removeComments("// test\n// test\nhello//inline\ndarkness")).equals("\nhello\ndarkness");
    });
});

describe("findRepoRoot", () => {
    it("should find repo root", () => {
        expect(findRepoRoot("")).equals("../..");
        expect(findRepoRoot(".")).equals("../..");
        expect(findRepoRoot("./")).equals("../..");
        expect(findRepoRoot("../")).equals("../..");
        expect(findRepoRoot("../..")).equals("../..");
        expect(findRepoRoot("../../")).equals("../..");
        expect(findRepoRoot("./../../")).equals("./../..");
        expect(findRepoRoot("../../.")).equals("../..");

        // Above the repo, which writes the error to console.error (checked here, rather than written to
        // the output of the build)
        const errors: string[] = [];
        const originalError = console.error;
        console.error = (...args: any[]) => {
            errors.push(args.join(" "));
        };
        try {
            expect(findRepoRoot("../../..")).equals(null);
        } finally {
            console.error = originalError;
        }
        expect(errors.length).equals(1);
        expect(errors[0]).contains("!!! Unable to locate the repo root [");
    });
});

describe("findPublishGroupsFile", () => {
    it("should find publish groups file", () => {
        console.log("cwd: " + process.cwd());
        expect(findPublishGroupsFile("")).equals("../../publish-groups.json");
        expect(findPublishGroupsFile(".")).equals("../../publish-groups.json");
        expect(findPublishGroupsFile("./")).equals("../../publish-groups.json");
        expect(findPublishGroupsFile("../")).equals("../../publish-groups.json");
        expect(findPublishGroupsFile("../..")).equals("../../publish-groups.json");
        expect(findPublishGroupsFile("../../")).equals("../../publish-groups.json");
        expect(findPublishGroupsFile("./../../")).equals("./../../publish-groups.json");
        expect(findPublishGroupsFile("../../.")).equals("../../publish-groups.json");
        expect(findPublishGroupsFile("../../..")).equals(null);
    });

    it("should find publish groups file", () => {
        console.log("cwd: " + process.cwd());
        expect(findPublishGroupsFile("", "publish-groups-example.json")).equals("./publish-groups-example.json");
        expect(findPublishGroupsFile(".", "publish-groups-example.json")).equals("./publish-groups-example.json");
        expect(findPublishGroupsFile("./", "publish-groups-example.json")).equals("./publish-groups-example.json");
        expect(findPublishGroupsFile("../", "publish-groups-example.json")).equals(null);
        expect(findPublishGroupsFile("../../..", "publish-groups-example.json")).equals(null);
    });

});