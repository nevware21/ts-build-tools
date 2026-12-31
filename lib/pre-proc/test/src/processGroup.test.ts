/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as fs from "fs";
import * as path from "path";
import { expect } from "@nevware21/tripwire";
import { processGroup } from "../../src/processGroup";

const CODE = "//#ifdef DEBUG\ndebug();\n//#endif\n";

describe("processGroup", () => {
    // In the build folder of the package, which is not in git
    const BUILD = path.resolve(__dirname, "../../build");
    let dir: string;
    let repo: string;
    let links: string[];
    let errors: string[];
    let listed: string[];
    let orgError: typeof console.error;
    let orgDebug: typeof console.debug;

    beforeEach(() => {
        fs.mkdirSync(BUILD, { recursive: true });
        dir = fs.mkdtempSync(path.join(BUILD, "group (x) [1]-"));
        repo = path.join(dir, "repo {a,b} +(c)");
        links = [];
        errors = [];
        listed = [];
        orgError = console.error;
        orgDebug = console.debug;
        console.error = (...args: any[]) => {
            errors.push(args.join(" "));
        };
        console.debug = (message: string) => {
            // The name of each file that is processed (the line for an updated file is indented further)
            const file = /^ {3}- (.*)$/.exec(message);
            if (file) {
                listed.push(path.relative(repo, file[1]).replace(/\\/g, "/"));
            }
        };
    });

    afterEach(() => {
        console.error = orgError;
        console.debug = orgDebug;

        // Remove the links first, so only the files of the test are removed
        links.forEach((link) => fs.unlinkSync(link));
        fs.rmSync(dir, { recursive: true, force: true });
    });

    function addFiles(...names: string[]) {
        names.forEach((name) => {
            const file = path.join(repo, name);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, CODE);
        });
    }

    // Links a folder (as a junction on Windows, which doesn't need any extra permission)
    function addLink(target: string, name: string) {
        const link = path.join(repo, name);
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.symlinkSync(path.join(repo, target), link, "junction");
        links.push(link);
    }

    // Processes the group folder, returning the names of the files that it changed (and restoring them)
    function getProcessed(group: string, names: string[]): string[] {
        processGroup({ repoRoot: repo, restoreOnly: false, globalContext: { defs: {} } } as any, path.join(repo, group).replace(/\\/g, "/"));

        return names.filter((name) => {
            const changed = fs.readFileSync(path.join(repo, name), "utf8") !== CODE;
            fs.writeFileSync(path.join(repo, name), CODE);
            return changed;
        });
    }

    it("processes the .ts files of the folders that match a glob pattern", () => {
        const names = [ "lib/a/src/1.ts", "lib/b/src/2.ts", "lib/b/test/3.ts", "lib/top.ts", "tools/src/4.ts", "p1/5.ts", "p2/6.ts", "p3/7.ts", "../sib/a/8.ts" ];
        addFiles(...names);

        const expected: { [pattern: string]: string[] } = {
            "lib/*": [ "lib/a/src/1.ts", "lib/b/src/2.ts", "lib/b/test/3.ts" ],
            "lib/*/src": [ "lib/a/src/1.ts", "lib/b/src/2.ts" ],
            "**/src": [ "lib/a/src/1.ts", "lib/b/src/2.ts", "tools/src/4.ts" ],
            "{lib/b,tools}/src": [ "lib/b/src/2.ts", "tools/src/4.ts" ],
            "lib/{a,b}/{src,test}": [ "lib/a/src/1.ts", "lib/b/src/2.ts", "lib/b/test/3.ts" ],
            "p{1..2}": [ "p1/5.ts", "p2/6.ts" ],
            "p[13]": [ "p1/5.ts", "p3/7.ts" ],
            "p[!13]": [ "p2/6.ts" ],
            "@(p1|tools)": [ "tools/src/4.ts", "p1/5.ts" ],
            "../sib/*": [ "../sib/a/8.ts" ]
        };
        Object.keys(expected).forEach((pattern) => {
            expect(getProcessed(pattern, names), pattern).deep.equals(expected[pattern]);
        });
        expect(errors).deep.equals([]);
    });

    it("processes the folders that do not match a !(...) pattern, also at the start of the group folder", () => {
        const names = [ "lib/a/1.ts", "lib/test/2.ts", "lib/.cfg/3.ts", "tools/src/4.ts", "other/5.ts", "!x/6.ts", ".dot/7.ts", "top.ts" ];
        addFiles(...names);

        // These also match the folders whose name starts with a "." (as in earlier versions)
        const expected: { [pattern: string]: string[] } = {
            "!(lib)": [ "tools/src/4.ts", "other/5.ts", "!x/6.ts", ".dot/7.ts" ],
            "!(lib|other|.*)": [ "tools/src/4.ts", "!x/6.ts" ],
            "!(lib)/src": [ "tools/src/4.ts" ],
            "!(t*)/!(test)": [ "lib/a/1.ts", "lib/.cfg/3.ts" ],
            "lib/!(test)": [ "lib/a/1.ts", "lib/.cfg/3.ts" ]
        };
        Object.keys(expected).forEach((pattern) => {
            expect(getProcessed(pattern, names), pattern).deep.equals(expected[pattern]);
        });
        expect(errors).deep.equals([]);

        // One that matches no folders is reported as a pattern
        expect(getProcessed("!(*)", names)).deep.equals([]);
        expect(errors).deep.equals([
            "!!! Unable to locate the group folder [" + repo.replace(/\\/g, "/") + "/!(*)] (as a glob pattern, it matches no folders with .ts files)"
        ]);

        // A folder with the name is used as is
        addFiles("!(lib)/8.ts");
        expect(getProcessed("!(lib)", names.concat("!(lib)/8.ts"))).deep.equals([ "!(lib)/8.ts" ]);
    });

    it("never matches a pattern as a negative one, which would match all the other files", () => {
        // A "!(" followed by "?:", "?=", "?!" or "?<" is a group of a regular expression, rather than a !(...)
        // pattern, and the glob library then reads the "!" as "all the files that do not match"
        const names = [ "lib/1.ts", "tools/2.ts", "other/3.ts", "other/4.js", "README.md", ".dot/5.ts", ".dot/hook", "x/6.ts" ];
        addFiles(...names);
        const groups = [ "!(?:lib|tools)", "!(?=lib)", "!(?!lib)", "!(?<!lib)", "{!(?:lib),none}", "{none,!(?:lib)}", "{./!(?:lib),none}", "{{!(?:lib),a},none}", "{none,!lib}", "{!lib,!x}", "{,a}!(?:lib)", "{,a}!(?=lib)", "{a,.}/!(?:lib)" ];
        groups.forEach((group) => {
            expect(getProcessed(group, names), group).deep.equals([]);
        });

        const root = repo.replace(/\\/g, "/");
        expect(errors).deep.equals(groups.map((group) => {
            // As path.join does for the group folders of the CLI
            return "!!! Unable to locate the group folder [" + root + "/" + group + "] (as a glob pattern, it matches no folders with .ts files)";
        }));
    });

    it("keeps a !(...) pattern inside braces, and the other folders of the braces", () => {
        const names = [ "lib/1.ts", "tools/2.ts", "x/3.ts", "x/lib/4.ts", "!y/5.ts" ];
        addFiles(...names);
        expect(getProcessed("{!(lib|x|!*),none}", names)).deep.equals([ "tools/2.ts" ]);
        expect(getProcessed("x/{!(lib),none}", names)).deep.equals([]);
        expect(getProcessed("{x,!x/lib}", names)).deep.equals([ "x/3.ts", "x/lib/4.ts" ]);
        expect(getProcessed("{!y,none}", names)).deep.equals([ "!y/5.ts" ]);
        expect(getProcessed("{,a}!y", names)).deep.equals([ "!y/5.ts" ]);
        expect(errors.length).equals(1);
    });

    it("only searches from the repo root, whatever each part of the braces starts with", () => {
        const names = [ "root.ts", "src/a.ts", "src/b/c.ts", "lib/d.ts" ];
        addFiles(...names);

        // Outside of the repo root, in a folder whose path has no characters that are read as a pattern
        const outside = fs.mkdtempSync(path.join(BUILD, "outside-"));
        try {
            const outsideFile = path.join(outside, "x.ts");
            fs.writeFileSync(outsideFile, CODE);
            const fullPath = outside.replace(/\\/g, "/");
            const rootPath = fullPath.replace(/^[a-z]:/i, "");
            [ "{" + rootPath + ",src}", "{src,{" + rootPath + ",none}}", "{" + fullPath + ",src}" ].forEach((group) => {
                expect(getProcessed(group, names), group).deep.equals([ "src/a.ts", "src/b/c.ts" ]);
                expect(fs.readFileSync(outsideFile, "utf8"), group).equals(CODE);
            });

            // An empty part, which leaves the "/" that follows the braces at the start
            expect(getProcessed("{,none}" + rootPath, names)).deep.equals([]);
            expect(fs.readFileSync(outsideFile, "utf8")).equals(CODE);
        } finally {
            fs.rmSync(outside, { recursive: true, force: true });
        }

        // An empty part (or a "/") is the repo root itself. Only checked after the patterns above, which fail
        // first (and only change the file of the test) if it would be the root of the drive. Each file is
        // only processed once
        [ "{,src}", "{src,}", "{lib,/}" ].forEach((group) => {
            listed = [];
            expect(getProcessed(group, names), group).deep.equals(names);
            expect(listed.sort(), group).deep.equals(names.slice().sort());
        });
        [ "{./src,src}", "{src,src/b}", "{src/,src}" ].forEach((group) => {
            listed = [];
            expect(getProcessed(group, names), group).deep.equals([ "src/a.ts", "src/b/c.ts" ]);
            expect(listed.sort(), group).deep.equals([ "src/a.ts", "src/b/c.ts" ]);
        });
    });

    it("finds the files of a repo root whose name has a quote, and not those of the folder without it", () => {
        // The glob library removes the quotes when it expands the braces of a pattern
        const names = [ "lib/p1/a.ts", "lib/p2/b.ts", "tools/c.ts" ];
        const expected: { [pattern: string]: string[] } = {
            "lib/{p1,p2}": [ "lib/p1/a.ts", "lib/p2/b.ts" ],
            "{lib/*,tools}": names,
            "{,tools}": names,
            "lib/*": [ "lib/p1/a.ts", "lib/p2/b.ts" ],
            "!(lib)": [ "tools/c.ts" ]
        };
        [ "bob's repo", "a'b'c", "a`b`c", "{a}' (b)" ].forEach((name) => {
            const otherName = name.replace(/['`]/g, "");
            [ otherName, name ].forEach((folder) => {
                repo = path.join(dir, folder);
                addFiles(...names);
            });

            const allNames = names.concat(names.map((file) => "../" + otherName + "/" + file));
            Object.keys(expected).forEach((pattern) => {
                expect(getProcessed(pattern, allNames), name + ": " + pattern).deep.equals(expected[pattern]);
            });
        });
        expect(errors).deep.equals([]);
    });

    it("does not process another file that a pattern with a | matches", () => {
        const names = [ "README.md", "x/1.ts", "x/2.js" ];
        addFiles(...names);
        expect(getProcessed("READ*|x", names)).deep.equals([]);
        expect(errors.length).equals(1);
        expect(getProcessed("@(READ*|x)", names)).deep.equals([ "x/1.ts" ]);
        expect(errors.length).equals(1);
    });

    it("reports a group folder that is only a !, rather than failing", () => {
        addFiles("src/a.ts");
        expect(getProcessed("!", [ "src/a.ts" ])).deep.equals([]);
        expect(errors).deep.equals([ "!!! Unable to locate the group folder [" + repo.replace(/\\/g, "/") + "/!]" ]);
    });

    it("only processes the .ts files, and not those whose name (or folder) starts with a dot", () => {
        const names = [ "src/a.ts", "src/a.d.ts", "src/a.tsx", "src/a.js", "src/.a.ts", "src/.b/c.ts", "src/d/e.ts" ];
        addFiles(...names);
        [ "src", "s*" ].forEach((group) => {
            expect(getProcessed(group, names), group).deep.equals([ "src/a.ts", "src/a.d.ts", "src/d/e.ts" ]);
        });
        expect(getProcessed("src/.b", names)).deep.equals([ "src/.b/c.ts" ]);
        expect(errors).deep.equals([]);
    });

    it("follows the linked folders, and ignores a link whose folder doesn't exist", () => {
        addFiles("target/sub/a.ts", "src/b.ts");
        addLink("target", "src/linked");
        addLink("missing", "src/broken");
        [ "src", "s*" ].forEach((group) => {
            expect(getProcessed(group, [ "target/sub/a.ts", "src/b.ts" ]), group).deep.equals([ "target/sub/a.ts", "src/b.ts" ]);
        });
        expect(errors).deep.equals([]);
    });

    it("reports a group folder that is not found", () => {
        addFiles("src/a.ts");
        const root = repo.replace(/\\/g, "/");
        [ "missing", "lib/*", "!src", "!s*" ].forEach((group) => {
            expect(getProcessed(group, [ "src/a.ts" ]), group).deep.equals([]);
        });
        expect(errors).deep.equals([
            "!!! Unable to locate the group folder [" + root + "/missing]",
            "!!! Unable to locate the group folder [" + root + "/lib/*] (as a glob pattern, it matches no folders with .ts files)",
            "!!! Unable to locate the group folder [" + root + "/!src]",
            "!!! Unable to locate the group folder [" + root + "/!s*] (as a glob pattern, it matches no folders with .ts files)"
        ]);
    });
});
