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
import { findFiles, findRepoRoot, getJson, removeComments, removeJsonTrailingComma } from "../../src/utils";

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
    });

    it ("should remove leading comments", () => {
        expect(removeComments("// test\n// test\nhello")).equals("\nhello");
    });

    it ("should remove leading comments", () => {
        expect(removeComments("// test\n// test\nhello//inline\ndarkness")).equals("\nhello\ndarkness");
    });

    it ("should not remove a // inside a string", () => {
        expect(removeComments("{ \"url\": \"https://example.com\" } // test")).equals("{ \"url\": \"https://example.com\" }");
        expect(removeComments("{ \"a\": \"x \\\"// y\\\" z\", // test\n\"b\": \"//\" }")).equals("{ \"a\": \"x \\\"// y\\\" z\",\n\"b\": \"//\" }");
        expect(removeComments("{ \"a\": 1 } // \"not\" a \"string\"")).equals("{ \"a\": 1 }");
        expect(removeComments("{ \"a\": \"x\\\\\" } // test")).equals("{ \"a\": \"x\\\\\" }");
    });

    it ("should not remove the line after an empty comment", () => {
        expect(removeComments("{\n  //\n  \"a\": 1,\n  \"b\": 2 //\n}")).equals("{\n  \"a\": 1,\n  \"b\": 2\n}");
        // The CR of a CR LF is also whitespace at the end of a line
        expect(removeComments("//\r\nhello\r\n//   \r\ndarkness")).equals("\nhello\ndarkness");
    });

    it ("should keep a very long string", () => {
        const text = "{ \"a\": \"" + new Array(3000001).join("x\\\"//,}") + "\"";
        expect(removeComments(text + " } // test") === text + " }").equals(true);
        expect(removeJsonTrailingComma(text + ", }") === text + " }").equals(true);
    });

    it ("should keep a string without its last quote up to the end of the line, without searching it again from each quote", () => {
        expect(removeComments("[ \"a\\\" // b\n] // c")).equals("[ \"a\\\" // b\n]");
        expect(removeJsonTrailingComma("[ \"a\\\", ]\n, ]")).equals("[ \"a\\\", ]\n ]");

        // Such as a coverage file that was not completely written. Takes many seconds when it is searched again
        const text = "[ \"" + new Array(50001).join("x\\\"");
        expect(removeComments(text) === text).equals(true);
        expect(removeJsonTrailingComma(text) === text).equals(true);
    });

    it ("should not remove a comma inside a string", () => {
        expect(removeJsonTrailingComma("{ \"a\": \"x, }\", }")).equals("{ \"a\": \"x, }\" }");
        expect(removeJsonTrailingComma("[ \"x\\\", ]\", ]")).equals("[ \"x\\\", ]\" ]");
    });
});

describe("getJson", () => {
    let dir: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "cov-json-"));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it("should read a JSON file whose strings contain a // or a trailing comma", () => {
        // Such as a coverage file with the source map of a module
        const value = {
            "/src/a.js": {
                path: "/src/a.js",
                inputSourceMap: { sources: [ "webpack://app/a.ts" ], sourcesContent: [ "// a comment\nconst x = [ 1, ];\n" ] }
            }
        };
        const fileName = path.join(dir, "coverage-final.json");
        fs.writeFileSync(fileName, JSON.stringify(value));
        expect(getJson(fileName)).deep.equals(value);
    });

    it("should read a JSON file with comments and trailing commas", () => {
        const fileName = path.join(dir, "config.json");
        fs.writeFileSync(fileName, "{\n    // A comment\n    \"url\": \"https://example.com\", // Another comment\n    \"list\": [ \"a, ]\", \"b\", ],\n}\n");
        expect(getJson(fileName)).deep.equals({ url: "https://example.com", list: [ "a, ]", "b" ] });

        // Also a trailing comma that is followed by a comment
        fs.writeFileSync(fileName, "{\n    \"list\": [ \"a\", // The last one\n    ], //\n    // Nothing else\n}\n");
        expect(getJson(fileName)).deep.equals({ list: [ "a" ] });
    });

    it("should read a JSON file that starts with a byte order mark", () => {
        const fileName = path.join(dir, "coverage-final.json");
        [ "{ \"a\": 1 }", "{ \"a\": 1, // A comment\n}", "// A comment\n{ \"a\": 1 }" ].forEach((text) => {
            fs.writeFileSync(fileName, "\uFEFF" + text);
            expect(getJson(fileName), text).deep.equals({ a: 1 });
        });
    });
});

describe("findFiles", () => {
    // In the build folder of the package, which is not in git
    const BUILD = path.resolve(__dirname, "../../build");
    const NAME = "coverage-final.json";
    let dir: string;
    let links: string[];

    beforeEach(() => {
        fs.mkdirSync(BUILD, { recursive: true });
        dir = fs.mkdtempSync(path.join(BUILD, "find [1] (a) {b}-"));
        links = [];
    });

    afterEach(() => {
        // Remove the links first, so only the files of the test are removed
        links.forEach((link) => fs.unlinkSync(link));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    function addFile(name: string) {
        const fileName = path.join(dir, name);
        fs.mkdirSync(path.dirname(fileName), { recursive: true });
        fs.writeFileSync(fileName, "{}");
    }

    // Links a folder (as a junction on Windows, which doesn't need any extra permission)
    function addLink(target: string, name: string) {
        const link = path.join(dir, name);
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.symlinkSync(path.join(dir, target), link, "junction");
        links.push(link);
    }

    it("should find the files in the folder and its sub folders", () => {
        [ "", "b/", "a/", "a/deep/er/", "with space (1) [x]/", "node_modules/pkg/" ].forEach((name) => addFile("cov/" + name + NAME));

        const expected = [ "", "a/", "b/", "with space (1) [x]/", "node_modules/pkg/", "a/deep/er/" ].map((name) => name + NAME);
        const root = path.join(dir, "cov");
        expect(findFiles(root, NAME).sort()).deep.equals(expected.slice().sort());

        // The files that are the fewest folders below it are first
        expect(findFiles(root, NAME)[0]).equals(NAME);
        expect(findFiles(root, NAME)[expected.length - 1]).equals("a/deep/er/" + NAME);

        // Also with a separator at the end, or a relative path
        expect(findFiles(root + path.sep, NAME)).deep.equals(findFiles(root, NAME));
        expect(findFiles(path.relative(process.cwd(), root), NAME)).deep.equals(findFiles(root, NAME));
    });

    it("should only find files with the same name", () => {
        [ "a/my-" + NAME, "a/" + NAME + ".bak", "a/coverage-finalxjson", "b/COVERAGE-FINAL.JSON", "c/" + NAME + "/other.txt" ].forEach((name) => addFile("cov/" + name));
        expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([]);

        // In a folder with the name
        addFile("cov/c/" + NAME + "/" + NAME);
        expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([ "c/" + NAME + "/" + NAME ]);
    });

    it("should skip the files and folders whose name starts with a dot", () => {
        [ "a/", ".nyc_output/", "a/.hidden/deep/" ].forEach((name) => addFile("cov/" + name + NAME));
        addFile("cov/.config.json");
        expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([ "a/" + NAME ]);
        expect(findFiles(path.join(dir, "cov"), ".config.json")).deep.equals([]);

        // But not when it is the folder to search
        expect(findFiles(path.join(dir, "cov/.nyc_output"), NAME)).deep.equals([ NAME ]);
    });

    it("should follow the links to other folders, and ignore one whose folder doesn't exist", () => {
        addFile("target/sub/" + NAME);
        addLink("target", "cov/linked");
        addLink("missing", "cov/broken");
        expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([ "linked/sub/" + NAME ]);

        // Also when it is the folder to search
        expect(findFiles(path.join(dir, "cov/linked"), NAME)).deep.equals([ "sub/" + NAME ]);
    });

    it("should not follow a link to a folder that it is in", () => {
        addFile("cov/a/b/" + NAME);
        addLink("cov", "cov/a/root");
        addLink("cov/a/b", "cov/a/b/self");
        expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([ "a/b/" + NAME ]);

        // Also through a folder above the one to search
        addLink("", "cov/a/up");
        expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([ "a/b/" + NAME ]);

        // Also when the folder to search is a link itself
        addLink("cov", "linked");
        expect(findFiles(path.join(dir, "linked"), NAME)).deep.equals([ "a/b/" + NAME ]);
    });

    it("should not follow a link to a folder that it is in whose path has another case (on Windows)", function () {
        if (path.sep !== "\\") {
            this.skip();
        }

        addFile("cov/a/" + NAME);
        const link = path.join(dir, "cov/a/root");
        fs.symlinkSync(path.join(dir, "cov").toUpperCase(), link, "junction");
        links.push(link);
        expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([ "a/" + NAME ]);
    });

    it("should skip a folder that is removed while searching, but not report any other error as an empty folder", () => {
        addFile("cov/a/" + NAME);
        addFile("cov/b/" + NAME);

        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const nodeFs = require("fs");
        const orgReaddir = nodeFs.readdirSync;
        const failFor = (code: string, name: string) => {
            nodeFs.readdirSync = (folder: string, options: any) => {
                if (path.basename(folder) === name) {
                    const error: any = new Error(code);
                    error.code = code;
                    throw error;
                }

                return orgReaddir(folder, options);
            };
        };
        try {
            failFor("ENOENT", "a");
            expect(findFiles(path.join(dir, "cov"), NAME)).deep.equals([ "b/" + NAME ]);
            failFor("EACCES", "a");
            expect(() => findFiles(path.join(dir, "cov"), NAME)).to.throw("EACCES");
            failFor("ENOENT", "cov");
            expect(() => findFiles(path.join(dir, "cov"), NAME)).to.throw("ENOENT");
        } finally {
            nodeFs.readdirSync = orgReaddir;
        }
    });

    it("should throw for a folder that doesn't exist", () => {
        expect(() => findFiles(path.join(dir, "missing"), NAME)).to.throw();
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

