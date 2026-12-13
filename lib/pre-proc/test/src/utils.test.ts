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
import { findRepoRoot, parseConfigText } from "../../src/utils";

describe("parseConfigText", () => {
    it("parses a config with comments and trailing commas", () => {
        expect(parseConfigText("// Config\n{\n    \"a\": 1, // one\n    \"b\": [ \"x\", ],\n}\n")).to.deep.equal({ a: 1, b: [ "x" ] });
    });

    it("allows a comment after a trailing comma", () => {
        const text =
            "{\n" +
            "    \"groups\": {\n" +
            "        \"src\": [ \"./src\", // the source\n" +
            "        ], // the groups\n" +
            "    },\n" +
            "    \"definitions\": { \"dbg\": { \"DEBUG\": true, // debug\n" +
            "    } } // end\n" +
            "}\r\n";
        expect(parseConfigText(text)).to.deep.equal({ groups: { src: [ "./src" ] }, definitions: { dbg: { DEBUG: true } } });
    });

    it("allows a byte order mark", () => {
        expect(parseConfigText("\uFEFF{ \"a\": 1 }")).to.deep.equal({ a: 1 });
        expect(parseConfigText("\uFEFF// Config\r\n{ \"a\": 1, }\r\n")).to.deep.equal({ a: 1 });
    });

    it("removes line and block comments", () => {
        const text = [
            "// leading comment",
            "{",
            "    /* block",
            "       comment */",
            "    \"a\": 1, // trailing comment",
            "    \"b\": /* inline */ 2,",
            "    \"c\": 3 // last",
            "}"
        ].join("\r\n");

        expect(parseConfigText(text)).to.deep.equal({ a: 1, b: 2, c: 3 });
        expect(parseConfigText("{ \"a\": 1 }\n// comment")).to.deep.equal({ a: 1 });
        expect(parseConfigText("{ \"a\": 1 }\r/* comment */")).to.deep.equal({ a: 1 });
    });

    it("keeps comment markers and commas inside strings", () => {
        const text = "{ \"url\": \"https://example.com/a\", \"glob\": \"src/**/*.ts\", \"text\": \"a,}\\\"//\", \"path\": \"C:\\\\x\\\\\" }";
        expect(parseConfigText(text)).to.deep.equal({ url: "https://example.com/a", glob: "src/**/*.ts", text: "a,}\"//", path: "C:\\x\\" });
        expect(parseConfigText("{\n    \"repoRoot\": \"//server/share\", // the repo\n    \"groups\": { \"g\": [ \"./a,\" ] }\n}")).to.deep.equal({ repoRoot: "//server/share", groups: { g: [ "./a," ] } });
    });

    it("removes trailing commas", () => {
        expect(parseConfigText("{ \"a\": [ 1, 2, ], \"b\": { \"c\": true, }, }")).to.deep.equal({ a: [ 1, 2 ], b: { c: true } });
        expect(parseConfigText("{ \"a\": 1, // comment\n}")).to.deep.equal({ a: 1 });
        expect(parseConfigText("{ \"a\": [ 1 , /* x */ ] }")).to.deep.equal({ a: [ 1 ] });
    });

    it("removes a comma that is followed by another comma, as earlier versions did", () => {
        expect(parseConfigText("{ \"a\": [ 1,, 2 ], \"b\": 1,, \"c\": 2 }")).to.deep.equal({ a: [ 1, 2 ], b: 1, c: 2 });
        expect(parseConfigText("{ \"a\": 1,, }")).to.deep.equal({ a: 1 });
        expect(parseConfigText("[ 1, /* x */ , // y\n 2 ]")).to.deep.equal([ 1, 2 ]);
        expect(parseConfigText("{ \"a\": \",,\" }")).to.deep.equal({ a: ",," });
    });

    it("removes many trailing commas without copying the text for each of them", function () {
        // 100,000 removed commas, which took about 10 seconds when each removal copied the text
        this.timeout(10000);
        const items: string[] = [];
        for (let lp = 0; lp < 100000; lp++) {
            items.push("[ 1, ]");
        }

        const start = Date.now();
        expect(parseConfigText("[ " + items.join(", ") + ", ]").length).equals(100000);
        expect(Date.now() - start).is.lessThan(2000);
    });

    it("reports the position of an error in the text, also after comments and removed commas", () => {
        const text = "/* A header\r\n   comment */\r\n{\r\n    \"a\": [ 1, ], // one\r\n    \"b\": 2 /* two */\r\n    \"c\": 3\r\n}\r\n";
        let message = "";
        try {
            parseConfigText(text);
        } catch (e) {
            message = e.message;
        }

        // The message format depends on the Node version, but it always includes the position
        expect(message).contains("position " + text.indexOf("\"c\""));
    });

    it("throws for text that is not valid", () => {
        expect(() => parseConfigText("{ \"a\": 1 \"b\": 2 }")).throws();
        expect(() => parseConfigText("[ , 1 ]")).throws();
        expect(() => parseConfigText("{ \"a\": \"x }")).throws();
        expect(() => parseConfigText("{ /* \"a\": 1 }")).throws();
        expect(() => parseConfigText("")).throws();
    });

    it("throws for a /* comment without its */, also after the value", () => {
        expect(() => parseConfigText("{ \"a\": 1 } /* x")).throws(SyntaxError, "Unterminated comment in JSON at position 11");
        expect(() => parseConfigText("{ \"a\": 1 }\n/*")).throws(SyntaxError, "Unterminated comment in JSON at position 11");
        expect(() => parseConfigText("{ \"a\": 1 } /* x *")).throws(SyntaxError, "Unterminated comment");
        expect(parseConfigText("{ \"a\": 1 } /**/")).to.deep.equal({ a: 1 });
        expect(parseConfigText("{ \"a\": \"/* x\" }")).to.deep.equal({ a: "/* x" });
    });
});

/**
 * Returns whether the folder or one of its parents has a .git folder or file.
 */
function hasGitAbove(dir: string): boolean {
    let current = path.resolve(dir);
    while (!fs.existsSync(path.join(current, ".git"))) {
        const parent = path.dirname(current);
        if (parent === current) {
            return false;
        }
        current = parent;
    }

    return true;
}

describe("findRepoRoot", function () {
    // The tests use the file system, which can be slow on a busy machine
    this.timeout(20000);

    it("should find repo root", function () {
        if (!fs.existsSync("../../.git")) {
            // Not run from a git checkout of the repo
            this.skip();
        }

        expect(findRepoRoot("")).equals("../..");
        expect(findRepoRoot(".")).equals("../..");
        expect(findRepoRoot("./")).equals("../..");
        expect(findRepoRoot("../")).equals("../..");
        expect(findRepoRoot("../..")).equals("../..");
        expect(findRepoRoot("../../")).equals("../..");
        expect(findRepoRoot("./../../")).equals("./../..");
        expect(findRepoRoot("../../.")).equals("../..");
    });

    it("should not find a repo root above the folder of the repo", function () {
        if (hasGitAbove("../../..")) {
            // The repo is inside another git repo or work tree
            this.skip();
        }

        expect(findRepoRoot("../../..", true)).equals(null);
    });

    describe("from an absolute folder", () => {
        let dir: string;
        let errors: string[];
        const orgError = console.error;

        beforeEach(() => {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-root-"));
            errors = [];
            console.error = (...args: any[]) => {
                errors.push(args.join(" "));
            };
        });

        afterEach(() => {
            console.error = orgError;
            try {
                fs.rmSync(dir, { recursive: true, force: true });
            } catch (e) {
                // ignore
            }
        });

        it("looks at most 11 folders up, and only reports a missing repo root when it is not quiet", () => {
            fs.mkdirSync(path.join(dir, ".git"));
            const root = dir.replace(/\\/g, "/");
            const dir11 = path.join(dir, "a/b/c/d/e/f/g/h/i/j/k");
            const dir12 = path.join(dir11, "l");
            fs.mkdirSync(dir12, { recursive: true });

            expect(path.resolve(findRepoRoot(dir))).equals(path.resolve(root));
            expect(path.resolve(findRepoRoot(dir11))).equals(path.resolve(root));
            expect(errors).to.deep.equal([]);

            expect(findRepoRoot(dir12, true)).equals(null);
            expect(errors).to.deep.equal([]);
            expect(findRepoRoot(dir12)).equals(null);
            expect(errors.length).equals(1);
            expect(errors[0]).contains("!!! Unable to locate the repo root [");
        });
    });
});

