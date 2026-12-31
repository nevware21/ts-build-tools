/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as cp from "child_process";
import * as fs from "fs";
import { builtinModules } from "module";
import * as path from "path";
import * as ts from "typescript";
import { expect } from "@nevware21/tripwire";
import { rollup } from "rollup";
import { createTempDir, removeTempDir } from "./testUtils";
import { findNonEs5Syntax } from "./es5Syntax";

// The tests of the built package (dist), which the other tests (run from the sources) do not cover
const PKG_ROOT = path.resolve(__dirname, "../..");
const MAIN_BUILDS = [ "dist/es5/main/rollup-pre-proc.js", "dist/es6/main/rollup-pre-proc.js" ];
const MOD_BUILDS = [ "dist/es5/mod/rollup-pre-proc.js", "dist/es6/mod/rollup-pre-proc.js" ];
const EXPORTED_VALUES = [ "buildContext", "processSource", "rollupPreProc" ];
const EXPORTED_TYPES = [ "IProcessResult", "IProcessSourceOptions", "IRollupPreProcOptions" ];

/**
 * Returns the names exported by the export declarations of an ES module.
 */
function getModuleExports(code: string): string[] {
    const source = ts.createSourceFile("mod.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const names: string[] = [];
    source.statements.forEach((statement) => {
        if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
            statement.exportClause.elements.forEach((element) => names.push(element.name.text));
        } else if (ts.isExportAssignment(statement)) {
            names.push("default");
        }
    });

    return names.sort();
}

/**
 * Returns the value of a string, or of strings joined with `+` (such as `"u" + "rl"`, which rollup
 * writes for `import.meta.url`), or `null` for any other expression.
 */
function getStringValue(node: ts.Node): string | null {
    if (ts.isStringLiteralLike(node)) {
        return node.text;
    }

    if (ts.isParenthesizedExpression(node)) {
        return getStringValue(node.expression);
    }

    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = getStringValue(node.left);
        const right = getStringValue(node.right);
        return left !== null && right !== null ? left + right : null;
    }

    return null;
}

/**
 * Returns the modules that the code loads: the `require` (also `module.require` or
 * `module["require"]`) calls, the `import` / `export ... from` declarations and the `import()` calls,
 * with "<dynamic>" for one whose name is not a string (or strings joined with `+`), and for any other
 * use of the `require` variable (such as `var r = require` or `require.resolve`, but not
 * `typeof require` or `require.main`) or of `createRequire`. A property or a declaration named
 * `require` (such as `{ require: 1 }`, `options.require`, `var require` or `var { require } = o`) is
 * not a use of it, while `{ require }` is.
 */
function getLoadedModules(fileName: string, code: string): string[] {
    const names: string[] = [];
    const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const isRequire = (expression: ts.Expression) => (ts.isIdentifier(expression) && expression.text === "require") ||
        (ts.isPropertyAccessExpression(expression) && expression.name.text === "require") ||
        (ts.isElementAccessExpression(expression) && getStringValue(expression.argumentExpression) === "require");
    const isOnlyName = (node: ts.Identifier) => {
        const parent: any = node.parent;
        if (ts.isPropertyAccessExpression(parent)) {
            // Such as options.require, but not module.require (an alias of it)
            return parent.name === node && !(ts.isIdentifier(parent.expression) && parent.expression.text === "module");
        }

        if (ts.isBindingElement(parent)) {
            // Such as `var { require } = o` or `var { require: r } = o`
            return parent.name === node || parent.propertyName === node;
        }

        return (ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent) ||
            ts.isFunctionExpression(parent) || ts.isParameter(parent) || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent) ||
            ts.isGetAccessorDeclaration(parent) || ts.isSetAccessorDeclaration(parent)) &&
            parent.name === node;
    };
    const visit = (node: ts.Node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
            const name = getStringValue(node.moduleSpecifier);
            names.push(name !== null ? name : "<dynamic>");
        } else if (ts.isCallExpression(node) && (isRequire(node.expression) || node.expression.kind === ts.SyntaxKind.ImportKeyword)) {
            const name = node.arguments[0] ? getStringValue(node.arguments[0]) : null;
            names.push(name !== null ? name : "<dynamic>");

            // Not the `require` itself (but the object of `module.require`, and the arguments)
            if (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) {
                visit(node.expression.expression);
            }

            node.arguments.forEach(visit);
            return;
        } else if (ts.isIdentifier(node) && ((node.text === "require" && !isOnlyName(node)) || node.text === "createRequire") &&
                !ts.isTypeOfExpression(node.parent) &&
                !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node && node.parent.name.text === "main")) {
            names.push("<dynamic>");
        }

        ts.forEachChild(node, visit);
    };

    visit(source);
    return names;
}

/**
 * Returns the files that npm packs from the folder (without running its scripts), sorted. npm runs
 * without the npm_config_* environment variables (such as the ones npm sets for the scripts it runs,
 * or a workspace setting), which could change what it does.
 */
function getPackedFiles(packDir: string): string[] {
    const env: { [name: string]: string } = {};
    Object.keys(process.env).forEach((name) => {
        if (!/^npm_config_/i.test(name)) {
            env[name] = process.env[name];
        }
    });

    const packed = JSON.parse(cp.execSync("npm pack --dry-run --json --ignore-scripts",
        { cwd: packDir, env, encoding: "utf8", stdio: [ "ignore", "pipe", "pipe" ], timeout: 120000 }));

    return packed[0].files.map((file: { path: string }) => file.path.replace(/\\/g, "/")).sort();
}

/**
 * Returns the package of a module name (such as "@scope/name" for "@scope/name/sub"), or `null`
 * for a Node.js built-in module (such as "fs" or "node:fs").
 */
function getPackageName(name: string): string | null {
    if (builtinModules.indexOf(name.replace(/^node:/, "")) !== -1) {
        return null;
    }

    return name.split("/").slice(0, name.charAt(0) === "@" ? 2 : 1).join("/");
}

describe("dist", function () {
    this.timeout(30000);

    let dir: string;

    before(() => {
        MAIN_BUILDS.concat(MOD_BUILDS, [ "dist/types/rollup-pre-proc.d.ts" ]).forEach((build) => {
            expect(fs.existsSync(path.join(PKG_ROOT, build)), "Build the package first: " + build).equals(true);
        });
    });

    beforeEach(() => {
        dir = createTempDir("rpp-dist-");
    });

    afterEach(() => {
        removeTempDir(dir);
    });

    it("only publishes the README, the LICENSE and the dist files", function () {
        // npm can take long to start on a busy computer
        this.timeout(150000);

        // npm packs a copy of the package (its package.json and .npmignore) with the files that are not
        // published (the LICENSE is copied into the package by its prepack script, which is not run here)
        const packDir = path.join(dir, "pack");
        [ "package.json", ".npmignore" ].forEach((name) => {
            fs.mkdirSync(packDir, { recursive: true });
            fs.copyFileSync(path.join(PKG_ROOT, name), path.join(packDir, name));
        });
        [
            "LICENSE", "README.md", "tsconfig.json", "rollup.config.js", "api-extractor.json", "src/index.ts", "test/src/a.test.ts",
            "dist/es5/main/rollup-pre-proc.js", "dist/es5/main/rollup-pre-proc.js.map", "dist/types/rollup-pre-proc.d.ts"
        ].forEach((name) => {
            fs.mkdirSync(path.dirname(path.join(packDir, name)), { recursive: true });
            fs.writeFileSync(path.join(packDir, name), "x\n");
        });

        expect(getPackedFiles(packDir)).to.deep.equal([
            "LICENSE", "README.md", "dist/es5/main/rollup-pre-proc.js", "dist/es5/main/rollup-pre-proc.js.map", "dist/types/rollup-pre-proc.d.ts",
            "package.json"
        ]);
    });

    it("has a prepack script that copies the LICENSE of the repo into the package", () => {
        // The LICENSE in the package folder is not in git (see .gitignore), so it is only there when the
        // prepack script copies it
        const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
        expect(pkg.scripts.prepack).equals("copyfiles -f ../../LICENSE .");
        expect(Object.keys(pkg.devDependencies)).contains("copyfiles");
        expect(fs.readFileSync(path.join(PKG_ROOT, "../../LICENSE"), "utf8")).contains("MIT License");
    });

    it("exports the same values from each build, without a default export", () => {
        MAIN_BUILDS.forEach((build) => {
            // eslint-disable-next-line @typescript-eslint/no-var-requires, security/detect-non-literal-require
            const lib = require(path.join(PKG_ROOT, build));
            expect(Object.keys(lib).sort(), build).to.deep.equal(EXPORTED_VALUES);
        });

        MOD_BUILDS.forEach((build) => {
            expect(getModuleExports(fs.readFileSync(path.join(PKG_ROOT, build), "utf8")), build).to.deep.equal(EXPORTED_VALUES);
        });

        const dts = fs.readFileSync(path.join(PKG_ROOT, "dist/types/rollup-pre-proc.d.ts"), "utf8");
        EXPORTED_TYPES.map((name) => "export declare interface " + name + " ").concat(EXPORTED_VALUES.map((name) => "export declare function " + name + "(")).forEach((declaration) => {
            expect(dts, declaration).contains(declaration);
        });
        expect(dts.split(/\r?\n/).filter((line) => line.indexOf("export default") === 0)).to.deep.equal([]);
    });

    it("only loads Node.js built-in modules and the dependencies or peer dependencies of the package", () => {
        // Such as @nevware21/ts-utils (a dependency of ts-preproc), which may not be installed where
        // the plugin is
        const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
        const allowed = Object.keys(pkg.dependencies || {}).concat(Object.keys(pkg.peerDependencies || {}));
        expect(allowed.sort()).to.deep.equal([ "@nevware21/ts-preproc", "@rollup/pluginutils", "magic-string", "rollup" ]);

        MAIN_BUILDS.concat(MOD_BUILDS).forEach((build) => {
            const modules = getLoadedModules(build, fs.readFileSync(path.join(PKG_ROOT, build), "utf8"));
            expect(modules, build).contains("@nevware21/ts-preproc");
            expect(modules.filter((name) => {
                const pkgName = getPackageName(name);
                return pkgName !== null && allowed.indexOf(pkgName) === -1;
            }), build).to.deep.equal([]);
        });

        // The check finds them
        expect(getLoadedModules("x.js", "require(\"a\"); import b from \"b\"; export * from \"c\"; import(\"d\"); require(e);"))
            .to.deep.equal([ "a", "b", "c", "d", "<dynamic>" ]);
        expect(getLoadedModules("x.js", "module.require(\"a\"); var r = require; r(\"b\"); require.resolve(\"c\"); require(\"module\").createRequire(__filename)(\"d\");"))
            .to.deep.equal([ "a", "<dynamic>", "<dynamic>", "module", "<dynamic>" ]);
        // Strings joined with + (as rollup writes for import.meta.url), and a property or declaration named require
        expect(getLoadedModules("x.js", "require(\"u\" + \"rl\"); require(\"a\" + b); module[\"require\"](\"c\"); var o = { require: 1 }; o.require; function require(n) {} var require = 1; f(function require() {});"))
            .to.deep.equal([ "url", "<dynamic>", "c" ]);
        expect(getLoadedModules("x.js", "var { require } = o; var { require: r } = o; var { x: require } = o; function f({ require }) {} var p = { get require() { return 1; } }; var q = { require };"))
            .to.deep.equal([ "<dynamic>" ]);
        expect([ "fs", "node:path", "@scope/name/sub", "name/sub", "<dynamic>" ].map(getPackageName)).to.deep.equal([ null, null, "@scope/name", "name", "<dynamic>" ]);
    });

    it("only uses ES5 syntax in the es5 builds", () => {
        MAIN_BUILDS.concat(MOD_BUILDS).filter((build) => build.indexOf("/es5/") !== -1).forEach((build) => {
            expect(findNonEs5Syntax(build, fs.readFileSync(path.join(PKG_ROOT, build), "utf8")), build).to.deep.equal([]);
        });

        // The check finds the syntax that is not ES5
        expect(findNonEs5Syntax("x.js", "var a = () => 1; let b = `x`; var c = { d }; var e = a ?? b; var f = /x/u; var { g } = a;").length).equals(7);
        expect(findNonEs5Syntax("x.js", "try {} catch {} var a = /(?<=a)b/; var b = /(?<n>a)/; f(a,); new F(a,); function g(a,) {} var h = function (a,) {};").length).equals(7);
        expect(findNonEs5Syntax("x.js", "try {} catch (e) {} var a = /\\(?<a/; var b = /(?:a)/; f(a); new F(a); function g(a) {} var h = { i: 1, };")).to.deep.equal([]);
        expect(findNonEs5Syntax("x.js", "var a = new RegExp(\"(?<n>a)\"); var b = RegExp(\"a\", \"u\"); var c = /[(?<]/; var d = new RegExp(\"[(?<]\", \"g\");"))
            .to.deep.equal([ "Regular expression lookbehind or named group (line 1)", "Regular expression flag (line 1)" ]);
        expect(findNonEs5Syntax("x.js", "[a, b] = [b, a]; ({ a: c } = o); var s = \"\\u{1F600}\"; var r = globalThis.RegExp(\"a\", \"u\"); import(\"x\"); var \\u{61}b = 1;"))
            .to.deep.equal([ "Destructuring assignment (line 1)", "Destructuring assignment (line 1)", "Code point escape (line 1)", "Regular expression flag (line 1)",
                "Dynamic import (line 1)", "Code point escape (line 1)" ]);
        expect(findNonEs5Syntax("x.js", "var s = \"\\\\u{1F600}\"; var t = \"\\u0041\"; a = [ b ]; o.RegExp; x.y(\"a\", \"u\"); a.b = { c: 1 };")).to.deep.equal([]);
        // A parse error (the parse diagnostics are internal to TypeScript, so check that they are still found)
        expect(findNonEs5Syntax("x.js", "var a = ;")).to.deep.equal([ "Parse error: Expression expected." ]);
    });

    it("applies the directives in a rollup build with each CommonJS build", () => {
        fs.writeFileSync(path.join(dir, "main.js"), "// #ifdef DEBUG\nconsole.log(\"debug\");\n// #else\nconsole.log(\"release\");\n// #endif\nexport const x = 1;\n");

        return MAIN_BUILDS.reduce((previous, build) => previous.then(() => {
            // eslint-disable-next-line @typescript-eslint/no-var-requires, security/detect-non-literal-require
            const lib = require(path.join(PKG_ROOT, build));
            const warnings: string[] = [];
            return rollup({
                input: path.join(dir, "main.js"),
                plugins: [ lib.rollupPreProc({ definitions: { DEBUG: true }, processBundle: true }) ],
                onwarn: (warning) => {
                    warnings.push(warning.message);
                }
            }).then((bundle) => bundle.generate({ format: "es", sourcemap: true }).then((output) => {
                return bundle.close().then(() => {
                    const chunk = output.output[0];
                    expect(chunk.code, build).contains("console.log(\"debug\")");
                    expect(chunk.code, build).not.contains("release");
                    expect(chunk.code, build).not.contains("#ifdef");
                    expect(chunk.map.sources.map((source) => path.basename(source)), build).to.deep.equal([ "main.js" ]);
                    expect(warnings, build).to.deep.equal([]);
                });
            }));
        }), Promise.resolve());
    });
});
