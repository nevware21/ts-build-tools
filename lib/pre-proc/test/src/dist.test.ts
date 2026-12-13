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
import * as os from "os";
import * as path from "path";
import * as url from "url";
import * as ts from "typescript";
import { expect } from "@nevware21/tripwire";

// The tests of the built package (dist): its exports, the syntax of the es5 builds, and the
// preProcess function, which loads the CLI bundle
const PKG_ROOT = path.resolve(__dirname, "../..");
const CLI = path.join(PKG_ROOT, "dist/bin/ts-preproc.js");
const LIB_BUILDS = [ "dist/es5/main/preproc.js", "dist/es6/main/preproc.js", "dist/es5/mod/preproc.js", "dist/es6/mod/preproc.js" ];

const EXPORTED_VALUES = [
    "LineEnding", "addDefinitionGroups", "convertFile", "findRepoRoot", "getLines", "isCommentedOut", "isDirective",
    "parseConfigText", "preProcess", "undefSrc"
];

const EXPORTED_TYPES = [
    "IDefinitions", "IGroupDefines", "IGroups", "ILine", "IPreProcDefaults", "IPreProcError", "IPreProcFile", "IStateContext",
    "PreProcReporter"
];

/**
 * Runs the script with node (as an ES module when `esm` is set), and returns the value it writes on
 * a line that starts with "@@" (as JSON), after checking that it succeeded.
 */
function runNode(script: string, esm?: boolean, cwd?: string): any {
    const args = esm ? [ "--input-type=module", "-e", script ] : [ "-e", script ];
    const result = cp.spawnSync(process.execPath, args, { cwd: cwd || PKG_ROOT, encoding: "utf8", timeout: 30000 });
    const output = (result.stdout || "") + (result.stderr || "") + (result.error ? " " + result.error : "");
    expect(result.status, output).equals(0);

    const line = (result.stdout || "").split(/\r?\n/).filter((value) => value.indexOf("@@") === 0)[0];
    expect(!!line, output).equals(true);

    return JSON.parse(line.substring(2));
}

/**
 * Returns `true` when the source of a regular expression has a lookbehind or a named group, that is a
 * "(?<" that is not escaped or in a character class (such as "[(?<]").
 */
function hasLookbehindOrNamedGroup(source: string): boolean {
    let inClass = false;
    for (let lp = 0; lp < source.length; lp++) {
        const ch = source.charAt(lp);
        if (ch === "\\") {
            lp++;
        } else if (inClass) {
            inClass = ch !== "]";
        } else if (ch === "[") {
            inClass = true;
        } else if (source.substring(lp, lp + 3) === "(?<") {
            return true;
        }
    }

    return false;
}

/**
 * Returns `true` when the text (of a string, including its quotes and escapes, or of an identifier)
 * has a code point escape, such as `\u{1F600}`, that is a `\u{` whose backslash is not escaped.
 */
function hasCodePointEscape(text: string): boolean {
    for (let lp = 0; lp < text.length; lp++) {
        if (text.charAt(lp) === "\\") {
            if (text.substring(lp + 1, lp + 3) === "u{") {
                return true;
            }

            lp++;
        }
    }

    return false;
}

/**
 * Returns the syntax that is not ES5 in the code (with its line), allowing the import and export
 * declarations of an ES module.
 */
function findNonEs5Syntax(fileName: string, code: string): string[] {
    const found: string[] = [];
    const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const add = (node: ts.Node, what: string) => {
        if (found.length < 20) {
            found.push(what + " (line " + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1) + ")");
        }
    };

    const visit = (node: ts.Node) => {
        // A RegExp created from strings (also as a property, such as globalThis.RegExp): its pattern and flags
        if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && node.arguments &&
                ((ts.isIdentifier(node.expression) && node.expression.text === "RegExp") ||
                (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "RegExp"))) {
            const pattern = node.arguments[0];
            const flags = node.arguments[1];
            if (pattern && ts.isStringLiteralLike(pattern) && hasLookbehindOrNamedGroup(pattern.text)) {
                add(node, "Regular expression lookbehind or named group");
            }

            if (flags && ts.isStringLiteralLike(flags) && /[uysdv]/.test(flags.text)) {
                add(node, "Regular expression flag");
            }
        }

        switch (node.kind) {
        case ts.SyntaxKind.ArrowFunction:
        case ts.SyntaxKind.ClassDeclaration:
        case ts.SyntaxKind.ClassExpression:
        case ts.SyntaxKind.TemplateExpression:
        case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
        case ts.SyntaxKind.TaggedTemplateExpression:
        case ts.SyntaxKind.SpreadElement:
        case ts.SyntaxKind.SpreadAssignment:
        case ts.SyntaxKind.ObjectBindingPattern:
        case ts.SyntaxKind.ArrayBindingPattern:
        case ts.SyntaxKind.ForOfStatement:
        case ts.SyntaxKind.ShorthandPropertyAssignment:
        case ts.SyntaxKind.ComputedPropertyName:
        case ts.SyntaxKind.YieldExpression:
        case ts.SyntaxKind.AwaitExpression:
        case ts.SyntaxKind.MetaProperty:
        case ts.SyntaxKind.BigIntLiteral:
            add(node, ts.SyntaxKind[node.kind]);
            break;
        case ts.SyntaxKind.MethodDeclaration:
            add(node, "MethodDeclaration");
            break;
        case ts.SyntaxKind.VariableDeclarationList:
            if (node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) {
                add(node, "let / const");
            }
            break;
        case ts.SyntaxKind.Parameter:
            if ((node as ts.ParameterDeclaration).initializer || (node as ts.ParameterDeclaration).dotDotDotToken) {
                add(node, "Default or rest parameter");
            }
            break;
        case ts.SyntaxKind.FunctionDeclaration:
        case ts.SyntaxKind.FunctionExpression:
            if ((node as ts.FunctionLikeDeclaration).asteriskToken || ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Async) {
                add(node, "Generator or async function");
            }
            if ((node as ts.FunctionLikeDeclaration).parameters.hasTrailingComma) {
                add(node, "Trailing comma after the parameters");
            }
            break;
        case ts.SyntaxKind.CatchClause:
            if (!(node as ts.CatchClause).variableDeclaration) {
                add(node, "Optional catch binding");
            }
            break;
        case ts.SyntaxKind.BinaryExpression:
            if ((node as ts.BinaryExpression).operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                    (ts.isArrayLiteralExpression((node as ts.BinaryExpression).left) || ts.isObjectLiteralExpression((node as ts.BinaryExpression).left))) {
                add(node, "Destructuring assignment");
            }
            if ([ ts.SyntaxKind.AsteriskAsteriskToken, ts.SyntaxKind.AsteriskAsteriskEqualsToken, ts.SyntaxKind.QuestionQuestionToken,
                ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken ]
                .indexOf((node as ts.BinaryExpression).operatorToken.kind) !== -1) {
                add(node, "Operator " + ts.SyntaxKind[(node as ts.BinaryExpression).operatorToken.kind]);
            }
            break;
        case ts.SyntaxKind.PropertyAccessExpression:
        case ts.SyntaxKind.ElementAccessExpression:
        case ts.SyntaxKind.CallExpression:
        case ts.SyntaxKind.NewExpression:
            if ((node as any).questionDotToken) {
                add(node, "Optional chaining");
            }
            if ((node as any).arguments && (node as any).arguments.hasTrailingComma) {
                add(node, "Trailing comma after the arguments");
            }
            if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
                add(node, "Dynamic import");
            }
            break;
        case ts.SyntaxKind.StringLiteral:
        case ts.SyntaxKind.Identifier:
            if (hasCodePointEscape(node.getText())) {
                add(node, "Code point escape");
            }
            break;
        case ts.SyntaxKind.RegularExpressionLiteral:
            if (/[uysdv]/.test(node.getText().substring(node.getText().lastIndexOf("/") + 1))) {
                add(node, "Regular expression flag");
            }
            if (hasLookbehindOrNamedGroup(node.getText().substring(1, node.getText().lastIndexOf("/")))) {
                add(node, "Regular expression lookbehind or named group");
            }
            break;
        case ts.SyntaxKind.NumericLiteral:
            if (/^0[bBoO]|_/.test(node.getText())) {
                add(node, "Numeric literal");
            }
            break;
        }

        ts.forEachChild(node, visit);
    };

    visit(source);
    if ((source as any).parseDiagnostics && (source as any).parseDiagnostics.length) {
        found.push("Parse error: " + ts.flattenDiagnosticMessageText((source as any).parseDiagnostics[0].messageText, "\n"));
    }

    return found;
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
 * Returns `true` for the name of a Node.js built-in module, such as "fs" or "node:fs".
 */
function isBuiltinModule(name: string) {
    return builtinModules.indexOf(name.replace(/^node:/, "")) !== -1;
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
        { cwd: packDir, env, encoding: "utf8", stdio: [ "ignore", "pipe", "pipe" ], timeout: 30000 }));

    return packed[0].files.map((file: { path: string }) => file.path.replace(/\\/g, "/")).sort();
}

/**
 * Returns the folder (its real path) of the package that the code in a folder loads, as node finds it
 * (in the node_modules folder of the folder or one of its parents), or `null`.
 */
function findPackageDir(name: string, fromDir: string): string | null {
    for (let dir = fromDir; ; dir = path.dirname(dir)) {
        const candidate = path.join(dir, "node_modules", name);
        if (fs.existsSync(path.join(candidate, "package.json"))) {
            return fs.realpathSync(candidate);
        }

        if (path.dirname(dir) === dir) {
            return null;
        }
    }
}

/**
 * Returns the installed package and the packages that it depends on (also indirectly), as
 * "name version".
 */
function getDependencyTree(name: string, fromDir: string, found: string[] = []): string[] {
    const dir = findPackageDir(name, fromDir);
    if (dir) {
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
        const key = pkg.name + " " + pkg.version;
        if (found.indexOf(key) === -1) {
            found.push(key);
            Object.keys(pkg.dependencies || {}).forEach((dependency) => getDependencyTree(dependency, dir, found));
        }
    }

    return found;
}

describe("dist", function () {
    // Each test starts node (with a timeout of 30 seconds), and some start it more than once
    this.timeout(60000);
    let dir: string;

    before(function() {
        LIB_BUILDS.concat([ "dist/bin/ts-preproc.js", "dist/types/preproc.d.ts", "dist/THIRD-PARTY-NOTICES.txt" ]).forEach((build) => {
            expect(fs.existsSync(path.join(PKG_ROOT, build)), "Build the package first: " + build).equals(true);
        });
    });

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "pp-dist-"));
    });

    afterEach(() => {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (e) {
            // ignore
        }
    });

    it("exports the same values from each library build", () => {
        LIB_BUILDS.forEach((build) => {
            let keys: string[];
            if (build.indexOf("/mod/") !== -1) {
                // An ES module (with a .js extension, which node only loads as a module with a .mjs one)
                const modFile = path.join(dir, build.replace(/[/\\]/g, "_") + ".mjs");
                fs.copyFileSync(path.join(PKG_ROOT, build), modFile);
                keys = runNode("const lib = await import(" + JSON.stringify(url.pathToFileURL(modFile).href) + "); console.log(\"@@\" + JSON.stringify(Object.keys(lib)));", true);
            } else {
                keys = runNode("console.log(\"@@\" + JSON.stringify(Object.keys(require(" + JSON.stringify(path.join(PKG_ROOT, build)) + "))));");
            }

            expect(keys.sort(), build).to.deep.equal(EXPORTED_VALUES);
        });
    });

    it("declares the exported values and types, without the internal state types", () => {
        const dts = fs.readFileSync(path.join(PKG_ROOT, "dist/types/preproc.d.ts"), "utf8");
        const source = ts.createSourceFile("preproc.d.ts", dts, ts.ScriptTarget.Latest, true);
        const names: string[] = [];
        source.statements.forEach((statement) => {
            const modifiers: ts.Node[] = (statement as any).modifiers || [];
            if (modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
                const name = (statement as any).name;
                if (name) {
                    names.push(name.text);
                } else if (ts.isVariableStatement(statement)) {
                    statement.declarationList.declarations.forEach((decl) => names.push((decl.name as ts.Identifier).text));
                }
            }
        });

        expect(names.sort()).to.deep.equal(EXPORTED_TYPES.concat(EXPORTED_VALUES).sort());
        expect(dts).not.contains("IState ");
        expect(dts).not.contains("DefinedState");
        expect(dts).not.contains("DirectiveType");
        expect(dts).not.contains("states");
    });

    it("only uses ES5 syntax in the es5 library builds", () => {
        [ "dist/es5/main/preproc.js", "dist/es5/mod/preproc.js" ].forEach((build) => {
            const code = fs.readFileSync(path.join(PKG_ROOT, build), "utf8");
            expect(findNonEs5Syntax(build, code), build).to.deep.equal([]);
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

    it("does not include globby in the library builds, which do not load the CLI bundle", () => {
        const cliCode = fs.readFileSync(CLI, "utf8");
        const marker = "Patterns must be a string";
        expect(cliCode).contains(marker);
        LIB_BUILDS.forEach((build) => {
            const code = fs.readFileSync(path.join(PKG_ROOT, build), "utf8");
            expect(code, build).not.contains(marker);
            expect(code.length, build).is.lessThan(cliCode.length / 2);
        });

        // Loading the library (and using the in-memory API) does not load the CLI bundle. The modules
        // loaded before it (such as the ones that nyc preloads when the tests run with coverage) are
        // not counted
        const loaded: string[] = runNode(
            "const base = Object.keys(require.cache);" +
            "const lib = require(" + JSON.stringify(path.join(PKG_ROOT, "dist/es5/main/preproc.js")) + ");" +
            "lib.convertFile({ defs: {} }, lib.getLines(\"//#ifdef A\\na();\\n//#endif\\n\"), () => {});" +
            "console.log(\"@@\" + JSON.stringify(Object.keys(require.cache).filter((name) => base.indexOf(name) === -1)));");
        expect(loaded.map((name) => path.basename(name))).to.deep.equal([ "preproc.js" ]);
    });

    it("runs the ts-preproc command with preProcess from the CommonJS builds, loading the CLI bundle", () => {
        [ "dist/es5/main/preproc.js", "dist/es6/main/preproc.js" ].forEach((build) => {
            const repo = path.join(dir, path.basename(path.dirname(path.dirname(build))));
            fs.mkdirSync(path.join(repo, "src"), { recursive: true });
            fs.writeFileSync(path.join(repo, "src/a.ts"), "//#ifdef DEBUG\ndebug();\n//#endif\n");
            fs.writeFileSync(path.join(repo, "preproc.json"), JSON.stringify({
                groups: { g: [ "./src" ] },
                definitions: { d: {} }
            }));

            // The paths are relative to the working directory passed, not to the current folder
            const result: { before: string[], after: string[] } = runNode(
                "const base = Object.keys(require.cache);" +
                "const lib = require(" + JSON.stringify(path.join(PKG_ROOT, build)) + ");" +
                "const before = Object.keys(require.cache).filter((name) => base.indexOf(name) === -1);" +
                "lib.preProcess(" + JSON.stringify(repo) + ", [ \"d\", \"g\", \"-C\", \"preproc.json\", \"-R\", \".\" ]);" +
                "console.log(\"@@\" + JSON.stringify({ before, after: Object.keys(require.cache) }));", false, os.tmpdir());

            expect(result.before.map((name) => path.basename(name)), build).to.deep.equal([ "preproc.js" ]);
            expect(result.after.map((name) => path.resolve(name)), build).contains(path.resolve(CLI));
            expect(fs.readFileSync(path.join(repo, "src/a.ts"), "utf8"), build).equals("//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n");
        });
    });

    it("only loads Node.js built-in modules, as the package has no dependencies (they are bundled)", () => {
        // globby and @nevware21/ts-utils are devDependencies, so they are not installed with the package
        const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
        expect(Object.keys(pkg.dependencies || {}).concat(Object.keys(pkg.peerDependencies || {}))).to.deep.equal([]);

        LIB_BUILDS.concat([ "dist/bin/ts-preproc.js", "dist/bin/ts-preproc-restore.js" ]).forEach((build) => {
            const modules = getLoadedModules(build, fs.readFileSync(path.join(PKG_ROOT, build), "utf8"));
            expect(modules.length > 0, build).equals(true);

            // The CommonJS library builds also load the CLI bundle (see below)
            expect(modules.filter((name) => !isBuiltinModule(name) && name !== "../../bin/ts-preproc.js"), build).to.deep.equal([]);
        });

        // The check finds them
        expect(getLoadedModules("x.js", "require(\"a\"); import b from \"b\"; export * from \"c\"; import(\"d\"); require(e); var f = require(\"node:fs\");"))
            .to.deep.equal([ "a", "b", "c", "d", "<dynamic>", "node:fs" ]);
        expect(getLoadedModules("x.js", "module.require(\"a\"); process.mainModule.require(\"b\"); var r = require; r(\"c\"); (0, require)(\"d\"); require.resolve(\"e\");"))
            .to.deep.equal([ "a", "b", "<dynamic>", "<dynamic>", "<dynamic>" ]);
        expect(getLoadedModules("x.js", "require(\"module\").createRequire(__filename)(\"a\"); if (typeof require === \"function\" && require.main === module) {}"))
            .to.deep.equal([ "module", "<dynamic>" ]);
        // Strings joined with + (as rollup writes for import.meta.url), and a property or declaration named require
        expect(getLoadedModules("x.js", "require(\"u\" + \"rl\"); require(\"a\" + b); module[\"require\"](\"c\"); var o = { require: 1 }; o.require; function require(n) {} var require = 1; f(function require() {});"))
            .to.deep.equal([ "url", "<dynamic>", "c" ]);
        expect(getLoadedModules("x.js", "var { require } = o; var { require: r } = o; var { x: require } = o; function f({ require }) {} var p = { get require() { return 1; } }; var q = { require };"))
            .to.deep.equal([ "<dynamic>" ]);
        expect([ "fs", "node:fs", "path", "globby", "@nevware21/ts-utils", "<dynamic>" ].filter(isBuiltinModule)).to.deep.equal([ "fs", "node:fs", "path" ]);
    });

    it("only refers to the CLI bundle from the CommonJS builds", () => {
        [ "dist/es5/main/preproc.js", "dist/es6/main/preproc.js" ].forEach((build) => {
            const code = fs.readFileSync(path.join(PKG_ROOT, build), "utf8");
            expect(code, build).contains("require(\"../../bin/ts-preproc.js\")");
        });

        // So bundlers of the ES module builds do not include it (with globby)
        [ "dist/es5/mod/preproc.js", "dist/es6/mod/preproc.js" ].forEach((build) => {
            const code = fs.readFileSync(path.join(PKG_ROOT, build), "utf8");
            expect(code, build).not.contains("require(");
            expect(code, build).not.contains("ts-preproc.js");
        });
    });

    it("lists the bundled third-party packages and their licenses in THIRD-PARTY-NOTICES.txt", () => {
        const notices = fs.readFileSync(path.join(PKG_ROOT, "dist/THIRD-PARTY-NOTICES.txt"), "utf8");
        const entries = notices.split(/\n-{80}\n/).slice(1).map((entry) => entry.trim());
        const names = entries.map((entry) => entry.substring(0, entry.indexOf(" ")));
        expect(names.slice().sort(), "sorted").to.deep.equal(names);

        // The installed packages (which the dist files were built from): ts-utils, globby and each package
        // that globby uses (also indirectly), whichever they are, except the ones whose code the bins do not
        // use, so they are not bundled (when a new one is reported here, check that its code is not in the
        // bins before adding it)
        const notBundled = [
            // The stream functions of globby (globbyStream), which the CLI does not use
            "@sindresorhus/merge-streams"
        ];
        const dependencies = getDependencyTree("@nevware21/ts-utils", PKG_ROOT).concat(getDependencyTree("globby", PKG_ROOT));
        const installed = dependencies.filter((entry) => notBundled.indexOf(entry.substring(0, entry.indexOf(" "))) === -1);
        notBundled.forEach((name) => {
            // Remove a package from the list once it is no longer installed
            expect(dependencies.map((entry) => entry.substring(0, entry.indexOf(" "))), "notBundled").contains(name);
        });
        expect(installed.length > 2, "globby and its dependencies are installed").equals(true);
        expect(entries.map((entry) => entry.split("\n")[0].replace(/ \([^)]*\)$/, "")), "THIRD-PARTY-NOTICES.txt").to.deep.equal(installed.sort());

        entries.forEach((entry) => {
            const lines = entry.split("\n");
            // The permissive licenses (check the license of any other package before adding it)
            expect(lines[0], entry).match(/^\S+ \d+\.\d+\.\d+\S* \((MIT|ISC|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|0BSD|BlueOak-1\.0\.0|CC0-1\.0)\)$/);
            expect(entry, lines[0]).match(/\nIncluded in: dist\//);
            // The license text (any text, as the bundled packages are resolved again in CI)
            expect(entry, lines[0]).match(/\n\n\S/);
        });

        // The library builds only include ts-utils, the bins also include globby
        expect(entries.filter((entry) => entry.indexOf("dist/es5/main/preproc.js") !== -1).map((entry) => entry.substring(0, entry.indexOf(" "))))
            .to.deep.equal([ "@nevware21/ts-utils" ]);
        expect(entries[names.indexOf("globby")]).contains("Included in: dist/bin/ts-preproc-restore.js, dist/bin/ts-preproc.js\n");
    });

    it("does not publish source maps for the bins", () => {
        [ "dist/bin/ts-preproc.js", "dist/bin/ts-preproc-restore.js" ].forEach((bin) => {
            expect(fs.readFileSync(path.join(PKG_ROOT, bin), "utf8"), bin).not.contains("//# sourceMappingURL=");
        });

        // The library builds still have them
        LIB_BUILDS.forEach((build) => {
            expect(fs.readFileSync(path.join(PKG_ROOT, build), "utf8"), build).contains("//# sourceMappingURL=preproc.js.map");
        });

        // Not even ones left from an earlier build: npm packs a copy of the package (its package.json and
        // .npmignore) with one, and with the other files that are not published (the LICENSE is copied
        // into the package by its prepack script, which is not run here)
        const packDir = path.join(dir, "pack");
        [ "package.json", ".npmignore" ].forEach((name) => {
            fs.mkdirSync(packDir, { recursive: true });
            fs.copyFileSync(path.join(PKG_ROOT, name), path.join(packDir, name));
        });
        [
            "LICENSE", "README.md", "tsconfig.json", "rollup.config.js", "src/index.ts", "test/src/a.test.ts",
            "dist/THIRD-PARTY-NOTICES.txt", "dist/bin/ts-preproc.js", "dist/bin/ts-preproc.js.map", "dist/bin/ts-preproc-restore.js",
            "dist/bin/ts-preproc-restore.js.map", "dist/es5/main/preproc.js", "dist/es5/main/preproc.js.map", "dist/types/preproc.d.ts"
        ].forEach((name) => {
            fs.mkdirSync(path.dirname(path.join(packDir, name)), { recursive: true });
            fs.writeFileSync(path.join(packDir, name), "x\n");
        });

        expect(getPackedFiles(packDir)).to.deep.equal([
            "LICENSE", "README.md", "dist/THIRD-PARTY-NOTICES.txt", "dist/bin/ts-preproc-restore.js", "dist/bin/ts-preproc.js",
            "dist/es5/main/preproc.js", "dist/es5/main/preproc.js.map", "dist/types/preproc.d.ts", "package.json"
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

    it("throws an error for preProcess from the ES module builds", () => {
        [ "dist/es5/mod/preproc.js", "dist/es6/mod/preproc.js" ].forEach((build) => {
            const modFile = path.join(dir, build.replace(/[/\\]/g, "_") + ".mjs");
            fs.copyFileSync(path.join(PKG_ROOT, build), modFile);
            const message: string = runNode(
                "const lib = await import(" + JSON.stringify(url.pathToFileURL(modFile).href) + ");" +
                "try { lib.preProcess(\".\", []); console.log(\"@@\" + JSON.stringify(\"no error\")); } catch (e) { console.log(\"@@\" + JSON.stringify(e.message)); }", true);
            expect(message, build).equals("!!! preProcess is only supported by the CommonJS builds of @nevware21/ts-preproc");
        });
    });

    it("does not run the command when the CLI bundle is loaded, rather than run", () => {
        const result: string = runNode("const cli = require(" + JSON.stringify(CLI) + "); console.log(\"@@\" + JSON.stringify(typeof cli.preProcess));");
        expect(result).equals("function");
    });
});
