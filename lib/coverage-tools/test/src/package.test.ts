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
import { builtinModules } from "module";
import { expect } from "@nevware21/tripwire";

const PKG_ROOT = path.resolve(__dirname, "../..");

// The CLI script
const BIN = "dist/bin/merge-coverage.js";

// The files of the package (sorted)
const PUBLISHED = [ "LICENSE", "README.md", "dist/THIRD-PARTY-NOTICES.txt", BIN, "package.json" ];

describe("package", () => {
    it("has a prepack script that copies the LICENSE of the repo into the package", () => {
        // The LICENSE in the package folder is not in git (see .gitignore), so it is only there when the
        // prepack script copies it
        const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
        expect(pkg.scripts.prepack).equals("copyfiles -f ../../LICENSE .");
        expect(Object.keys(pkg.devDependencies)).contains("copyfiles");
        expect(fs.readFileSync(path.join(PKG_ROOT, "../../LICENSE"), "utf8")).contains("MIT License");
    });

    it("publishes the CLI script without its source map, and not the files used to build it", function () {
        // npm can take long to start on a busy computer
        this.timeout(150000);
        expect(fs.existsSync(path.join(PKG_ROOT, BIN)), "Build the package first: " + BIN).equals(true);
        expect(fs.readFileSync(path.join(PKG_ROOT, BIN), "utf8")).not.contains("//# sourceMappingURL=");

        // npm packs a copy of the package (its package.json and .npmignore) with a source map (as one left
        // from an earlier build) and the other files that are not published
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-"));
        try {
            [ "package.json", ".npmignore" ].forEach((name) => {
                fs.copyFileSync(path.join(PKG_ROOT, name), path.join(dir, name));
            });
            PUBLISHED.filter((name) => name !== "package.json").concat([ BIN + ".map", "tsconfig.json", "rollup.config.js", "src/a.ts", "test/src/a.test.ts" ]).forEach((name) => {
                fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
                fs.writeFileSync(path.join(dir, name), "x\n");
            });

            // Without the npm settings of an npm script that runs the tests
            const env: { [name: string]: string } = {};
            Object.keys(process.env).forEach((name) => {
                if (!/^npm_config_/i.test(name)) {
                    env[name] = process.env[name];
                }
            });

            const packed = JSON.parse(cp.execSync("npm pack --dry-run --json --ignore-scripts", { cwd: dir, env, encoding: "utf8", stdio: [ "ignore", "pipe", "pipe" ], timeout: 120000 }));
            expect(packed[0].files.map((file: { path: string }) => file.path.replace(/\\/g, "/")).sort()).to.deep.equal(PUBLISHED);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it("only depends on the packages that the CLI script loads, and lists the bundled ones with their licenses", () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
        const bin = fs.readFileSync(path.join(PKG_ROOT, BIN), "utf8");
        Object.keys(pkg.dependencies).forEach((name) => {
            expect(bin, name).contains("require(\"" + name + "\")");
        });

        // It only loads those and the modules of Node.js
        const loaded = (bin.match(/\brequire\("[^"]+"\)/g) || []).map((value) => value.substring(9, value.length - 2));
        expect(loaded.filter((name) => builtinModules.indexOf(name) === -1).sort()).deep.equals(Object.keys(pkg.dependencies).sort());

        const notices = fs.readFileSync(path.join(PKG_ROOT, "dist/THIRD-PARTY-NOTICES.txt"), "utf8");
        expect(notices.indexOf("@nevware21/coverage-tools - third-party notices\n")).equals(0);
        const entries = notices.split(/\n-{80}\n/).slice(1).map((entry) => entry.trim());
        const names = entries.map((entry) => entry.substring(0, entry.indexOf(" ")));
        expect(names).contains("@nevware21/ts-utils");
        entries.forEach((entry) => {
            expect(entry).contains("Included in: " + BIN);
            expect(/Permission|permission/.test(entry), entry.substring(0, 100)).equals(true);
        });
    });
});
