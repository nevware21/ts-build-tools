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
import { rollup, Plugin, RollupCache } from "rollup";
import { rollupPreProc } from "../../src/index";
import { IRollupPreProcOptions } from "../../src/interfaces";
import { createTempDir, decodeMappings, findPosition, originalPosition, removeTempDir, sourcePosition, writeConfig } from "./testUtils";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface IBuildResult {
    code: string;
    map: any;
    watchFiles: string[];
}

const ROOT = path.resolve(__dirname, "virtual-src");

/**
 * Serves the modules (named relative to `root`) from memory, so the tests do not depend on files on disk.
 */
function virtualModules(modules: { [name: string]: string }, root: string): Plugin {
    const files: { [id: string]: string } = {};
    Object.keys(modules).forEach((name) => {
        files[path.join(root, name)] = modules[name];
    });

    return {
        name: "virtual-modules",
        resolveId(source: string, importer?: string) {
            const id = importer ? path.resolve(path.dirname(importer), source) : source;
            return Object.prototype.hasOwnProperty.call(files, id) ? id : null;
        },
        load(id: string) {
            return Object.prototype.hasOwnProperty.call(files, id) ? files[id] : null;
        }
    };
}

function build(modules: { [name: string]: string }, options: IRollupPreProcOptions, root = ROOT, input = "main.js"): Promise<IBuildResult> {
    return rollup({
        input: path.join(root, input),
        plugins: [ virtualModules(modules, root), rollupPreProc(options) ],
        onwarn: () => { /* ignore */ }
    }).then((bundle) => {
        return bundle.generate({ format: "es", sourcemap: true }).then((output) => {
            const watchFiles = bundle.watchFiles;
            return bundle.close().then(() => {
                return { code: output.output[0].code, map: output.output[0].map, watchFiles };
            });
        });
    });
}

/**
 * Returns the code lines of the output, without comment lines and empty lines.
 */
function codeLines(code: string): string[] {
    return code.split(/\r\n|\r|\n/).map((line) => line.trim()).filter((line) => line && line.indexOf("//") !== 0);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("rollup build", function () {
    this.timeout(20000);

    const modules = {
        "main.js":
            "import { run } from './run.js';\n" +
            "export function main(r) {\n" +
            "    // #ifdef PRODUCTION\n" +
            "    run('production');\n" +
            "    // #else\n" +
            "    debugOnlyCall(r);\n" +
            "    // #endif\n" +
            "\n" +
            "    // #if LEVEL > 1\n" +
            "    run('level 2');\n" +
            "    // #elif LEVEL > 0\n" +
            "    run('level 1');\n" +
            "    // #else\n" +
            "    run('level 0');\n" +
            "    // #endif\n" +
            "    return 'after';\n" +
            "}\n",
        "run.js":
            "export function run(value) {\n" +
            "    // #ifdef DEBUG\n" +
            "\n" +
            "    console.log('debug', value);\n" +
            "    // #endif\n" +
            "    record(value);\n" +
            "}\n"
    };

    it("comments out the excluded code of each module", () => {
        return build(modules, { definitions: { PRODUCTION: true, LEVEL: 1 } }).then((result) => {
            expect(codeLines(result.code)).to.deep.equal([
                "function run(value) {",
                "record(value);",
                "}",
                "function main(r) {",
                "run('production');",
                "run('level 1');",
                "return 'after';",
                "}",
                "export { main };"
            ]);
            expect(result.code).contains("//#:(!PRODUCTION) debugOnlyCall(r);");
            expect(result.code).contains("//#:(!DEBUG) console.log('debug', value);");
        });
    });

    it("removes the excluded code and directives with removeExcluded", () => {
        return build(modules, { definitions: { DEBUG: true, LEVEL: 2 }, removeExcluded: true }).then((result) => {
            expect(result.code).not.contains("//#:");
            expect(result.code).not.contains("// #");
            expect(codeLines(result.code)).to.deep.equal([
                "function run(value) {",
                "console.log('debug', value);",
                "record(value);",
                "}",
                "function main(r) {",
                "debugOnlyCall(r);",
                "run('level 2');",
                "return 'after';",
                "}",
                "export { main };"
            ]);
        });
    });

    it("keeps the excluded code out when the bundle cleanup is enabled", () => {
        return build(modules, { definitions: { PRODUCTION: true }, processBundle: true }).then((result) => {
            expect(result.code).not.contains("//#:");
            expect(result.code).not.contains("// #");
            expect(codeLines(result.code)).to.deep.equal([
                "function run(value) {",
                "record(value);",
                "}",
                "function main(r) {",
                "run('production');",
                "run('level 0');",
                "return 'after';",
                "}",
                "export { main };"
            ]);
        });
    });

    it("maps the output back to the original modules", () => {
        return build(modules, { definitions: { PRODUCTION: true }, removeExcluded: true }).then((result) => {
            const map = result.map;
            const sources: string[] = map.sources;
            const mainIdx = sources.indexOf(sources.filter((source) => /main\.js$/.test(source))[0]);
            const runIdx = sources.indexOf(sources.filter((source) => /run\.js$/.test(source))[0]);
            expect(mainIdx >= 0 && runIdx >= 0 && mainIdx !== runIdx).equals(true);

            [ "run('production')", "run('level 0')", "return 'after'" ].forEach((text) => {
                expect(originalPosition(map, findPosition(result.code, text)), text).to.deep.equal(sourcePosition(mainIdx, modules["main.js"], text));
            });
            expect(originalPosition(map, findPosition(result.code, "record(value)"))).to.deep.equal(sourcePosition(runIdx, modules["run.js"], "record(value)"));
        });
    });

    it("reports the source map as broken when sourceMap is false, rather than keeping a map that no longer matches", () => {
        const check = (options: IRollupPreProcOptions) => {
            const warnings: any[] = [];
            return rollup({
                input: path.join(ROOT, "main.js"),
                plugins: [ virtualModules(modules, ROOT), rollupPreProc(options) ],
                onwarn: (warning) => {
                    warnings.push(warning);
                }
            }).then((bundle) => {
                return bundle.generate({ format: "es", sourcemap: true }).then(() => bundle.close());
            }).then(() => {
                return warnings.filter((warning) => warning.code === "SOURCEMAP_BROKEN").map((warning) => warning.plugin);
            });
        };

        return check({ definitions: { PRODUCTION: true }, removeExcluded: true, sourceMap: false }).then((broken) => {
            expect(broken.length > 0).equals(true);
            expect(broken.every((plugin) => plugin === "rollup-pre-proc")).equals(true);

            // Also for the bundle cleanup alone
            return check({ processFiles: false, processBundle: true, sourceMap: false });
        }).then((broken) => {
            expect(broken).to.deep.equal([ "rollup-pre-proc" ]);

            // With the source maps, nothing is reported
            return check({ definitions: { PRODUCTION: true }, removeExcluded: true, processBundle: true });
        }).then((broken) => {
            expect(broken).to.deep.equal([]);

            // Nor when the lines are only commented out (no code is moved)
            return check({ definitions: { PRODUCTION: true }, sourceMap: false });
        }).then((broken) => {
            expect(broken).to.deep.equal([]);
        });
    });

    it("keeps the source maps correct when sourceMap is false and the lines are only commented out", () => {
        return build(modules, { definitions: { PRODUCTION: true }, sourceMap: false }).then((result) => {
            const map = result.map;
            const sources: string[] = map.sources;
            const mainIdx = sources.indexOf(sources.filter((source) => /main\.js$/.test(source))[0]);
            const runIdx = sources.indexOf(sources.filter((source) => /run\.js$/.test(source))[0]);
            expect(mainIdx >= 0 && runIdx >= 0 && mainIdx !== runIdx).equals(true);
            expect(result.code).contains("//#:(!PRODUCTION) ");

            [ "run('production')", "run('level 0')", "return 'after'" ].forEach((text) => {
                expect(originalPosition(map, findPosition(result.code, text)), text).to.deep.equal(sourcePosition(mainIdx, modules["main.js"], text));
            });
            expect(originalPosition(map, findPosition(result.code, "record(value)"))).to.deep.equal(sourcePosition(runIdx, modules["run.js"], "record(value)"));
        });
    });

    it("generates the same source maps when the plugin leaves out the map of a module whose code is not moved", () => {
        const getBuild = (allMaps: boolean, definitions: { [name: string]: any }) => {
            const plugin: any = rollupPreProc({ definitions });
            const maps: any[] = [];
            const transform = plugin.transform;
            plugin.transform = function () {
                const result = transform.apply(this, arguments);
                if (result) {
                    maps.push(result.map);
                }

                return result;
            };

            if (allMaps) {
                // It always generates them for the Vite dev server
                plugin.configResolved({ command: "serve" });
            }

            return rollup({
                input: path.join(ROOT, "main.js"),
                plugins: [ virtualModules(modules, ROOT), plugin ]
            }).then((bundle) => {
                return bundle.generate({ format: "es", sourcemap: true }).then((output) => {
                    return bundle.close().then(() => ({ code: output.output[0].code, map: output.output[0].map, maps }));
                });
            });
        };

        return [ {}, { PRODUCTION: true }, { DEBUG: true, LEVEL: 2 } ].reduce((promise: Promise<any>, definitions) => {
            return promise.then(() => Promise.all([ getBuild(false, definitions), getBuild(true, definitions) ])).then((results) => {
                expect(results[1].maps.length > 0 && results[1].maps.every((map: any) => !!map.mappings)).equals(true);
                expect(results[0].maps).to.deep.equal(results[1].maps.map((): any => null));
                expect(results[0].code).equals(results[1].code);

                // The same mappings for each line, except for the empty lines that are commented out (whose
                // comment only has a mapping, to that empty line, when the plugin leaves out the map)
                const decoded = results.map((result) => decodeMappings(result.map.mappings));
                expect(decoded[0].length).equals(decoded[1].length);
                results[0].code.split("\n").forEach((line: string, idx: number) => {
                    if (!/^\/\/#:\([^)]*\) $/.test(line)) {
                        expect(decoded[0][idx], line).to.deep.equal(decoded[1][idx]);
                    }
                });
                expect(results[0].map.sources).to.deep.equal(results[1].map.sources);
                expect(results[0].map.sourcesContent).to.deep.equal(results[1].map.sourcesContent);
                expect(results[0].map.sourcesContent.slice().sort()).to.deep.equal([ modules["main.js"], modules["run.js"] ].sort());
            });
        }, Promise.resolve());
    });

    it("maps the code after a block comment or template literal that ends in a commented out line", () => {
        const code =
            "/* a comment\n" +
            "// #ifdef DEBUG\n" +
            "end */ used(1);\n" +
            "// #endif\n" +
            "export const text = `\n" +
            "// #ifdef DEBUG\n" +
            "a ${used(2)} b`, other = used(3);\n" +
            "// #endif\n";
        return build({ "main.js": code }, { definitions: {} }).then((result) => {
            expect(result.code).contains("//#:(!DEBUG) a ${used(2)} b`");
            [ "used(1)", "used(2)", "used(3)" ].forEach((text) => {
                expect(originalPosition(result.map, findPosition(result.code, text)), text).to.deep.equal(sourcePosition(0, code, text));
            });
        });
    });

    it("only processes the modules of the sourceGroup", () => {
        const root = createTempDir("rpp-rollup-");
        try {
            fs.mkdirSync(path.join(root, ".git"));
            fs.mkdirSync(path.join(root, "src"));
            writeConfig(root, { groups: { src: [ "./src" ] } });
            const groupModules = {
                "src/main.js": "import { other } from '../other/other.js';\nexport function main() {\n    // #ifdef DEBUG\n    debug();\n    // #endif\n    return other();\n}\n",
                "other/other.js": "export function other() {\n    // #ifdef DEBUG\n    debug();\n    // #endif\n    return 1;\n}\n"
            };

            return build(groupModules, { configFile: "preproc.json", cwd: root, sourceGroup: "src" }, root, "src/main.js").then((result) => {
                expect(codeLines(result.code)).to.deep.equal([
                    "function other() {",
                    "debug();",
                    "return 1;",
                    "}",
                    "function main() {",
                    "return other();",
                    "}",
                    "export { main };"
                ]);
                expect(result.watchFiles).contains(path.join(root, "preproc.json"));
            }).then(() => removeTempDir(root), (e) => {
                removeTempDir(root);
                throw e;
            });
        } catch (e) {
            removeTempDir(root);
            throw e;
        }
    });

    it("transforms a module restored from rollup's cache again when the build has other definitions", () => {
        // The modules that rollup transforms (rather than restoring them from its cache)
        let transformed: string[] = [];
        const counter: Plugin = {
            name: "counter",
            transform(code: string, id: string) {
                transformed.push(path.basename(id));
                return null;
            }
        };
        const run = (options: IRollupPreProcOptions, cache?: RollupCache) => {
            transformed = [];
            return rollup({
                input: path.join(ROOT, "main.js"),
                cache,
                plugins: [ virtualModules(modules, ROOT), rollupPreProc(options), counter ],
                onwarn: () => { /* ignore */ }
            }).then((bundle) => {
                const newCache = bundle.cache;
                return bundle.generate({ format: "es" }).then((output) => bundle.close().then(() => ({ code: output.output[0].code, cache: newCache })));
            });
        };

        return run({ definitions: { PRODUCTION: true, LEVEL: 1 } }).then((first) => {
            expect(transformed.sort()).to.deep.equal([ "main.js", "run.js" ]);
            expect(codeLines(first.code)).contains("run('production');");

            return run({ definitions: { LEVEL: 2 } }, first.cache);
        }).then((second) => {
            expect(transformed.sort()).to.deep.equal([ "main.js", "run.js" ]);
            expect(codeLines(second.code)).contains("debugOnlyCall(r);");
            expect(codeLines(second.code)).contains("run('level 2');");
            expect(codeLines(second.code)).not.contains("run('production');");

            // The same definitions: the cached modules are used
            return run({ definitions: { LEVEL: 2 } }, second.cache).then((third) => {
                expect(transformed).to.deep.equal([]);
                expect(third.code).equals(second.code);

                // A module that is no longer processed has all of its branches again
                return run({ definitions: { LEVEL: 2 }, include: "**/run.js" }, third.cache);
            });
        }).then((fourth) => {
            expect(transformed).to.deep.equal([ "main.js" ]);
            expect(codeLines(fourth.code)).contains("run('production');");
            expect(codeLines(fourth.code)).contains("debugOnlyCall(r);");
        });
    });

    it("transforms a cached module again also when an earlier plugin answers false for it, as @rollup/plugin-commonjs does", () => {
        let transformed: string[] = [];
        const counter: Plugin = {
            name: "counter",
            transform(code: string, id: string) {
                transformed.push(path.basename(id));
                return null;
            }
        };
        const cachedFirst: Plugin = {
            name: "cached-first",
            shouldTransformCachedModule() {
                return false;
            }
        };
        const run = (options: IRollupPreProcOptions, cache?: RollupCache) => {
            transformed = [];
            return rollup({
                input: path.join(ROOT, "main.js"),
                cache,
                plugins: [ virtualModules(modules, ROOT), cachedFirst, rollupPreProc(options), counter ],
                onwarn: () => { /* ignore */ }
            }).then((bundle) => {
                const newCache = bundle.cache;
                return bundle.generate({ format: "es" }).then((output) => bundle.close().then(() => ({ code: output.output[0].code, cache: newCache })));
            });
        };

        return run({ definitions: { PRODUCTION: true } }).then((first) => {
            expect(codeLines(first.code)).contains("run('production');");

            return run({ definitions: {} }, first.cache);
        }).then((second) => {
            expect(transformed.sort()).to.deep.equal([ "main.js", "run.js" ]);
            expect(codeLines(second.code)).contains("debugOnlyCall(r);");
            expect(codeLines(second.code)).not.contains("run('production');");

            // The same definitions: the earlier plugin decides
            return run({ definitions: {} }, second.cache);
        }).then(() => {
            expect(transformed).to.deep.equal([]);
        });
    });

    it("keeps the definitions of each rollup-pre-proc plugin apart in rollup's cache", () => {
        let transformed: string[] = [];
        const counter: Plugin = {
            name: "counter",
            transform(code: string, id: string) {
                transformed.push(path.basename(id));
                return null;
            }
        };
        const run = (optionsList: IRollupPreProcOptions[], cache?: RollupCache) => {
            transformed = [];
            return rollup({
                input: path.join(ROOT, "main.js"),
                cache,
                plugins: [ virtualModules(modules, ROOT) as Plugin ].concat(optionsList.map((options) => rollupPreProc(options)), [ counter ]),
                onwarn: () => { /* ignore */ }
            }).then((bundle) => {
                const newCache = bundle.cache;
                return bundle.generate({ format: "es" }).then((output) => bundle.close().then(() => ({ code: output.output[0].code, cache: newCache })));
            });
        };

        // Each processes one of the modules, with other definitions
        const separate = [ { definitions: { PRODUCTION: true }, include: "**/main.js" }, { definitions: { DEBUG: true }, include: "**/run.js" } ];

        // Both process both modules (the second one restores the lines that the first one commented out)
        const overlapping = [ { definitions: { PRODUCTION: true } }, { definitions: { DEBUG: true }, removeExcluded: true } ];
        return run(separate).then((first) => {
            expect(transformed.sort()).to.deep.equal([ "main.js", "run.js" ]);
            expect(codeLines(first.code)).contains("run('production');");
            expect(codeLines(first.code)).not.contains("debugOnlyCall(r);");
            expect(codeLines(first.code)).contains("console.log('debug', value);");

            return run(separate, first.cache).then((second) => {
                expect(transformed).to.deep.equal([]);
                expect(second.code).equals(first.code);

                // Without the first one (the other one is then the first rollup-pre-proc plugin)
                return run([ separate[1] ], second.cache);
            });
        }).then((third) => {
            expect(transformed.sort()).to.deep.equal([ "main.js", "run.js" ]);
            expect(codeLines(third.code)).contains("run('production');");
            expect(codeLines(third.code)).contains("debugOnlyCall(r);");
            expect(codeLines(third.code)).contains("console.log('debug', value);");

            return run(overlapping);
        }).then((fourth) => {
            expect(transformed.sort()).to.deep.equal([ "main.js", "run.js" ]);
            expect(codeLines(fourth.code)).contains("debugOnlyCall(r);");

            return run(overlapping, fourth.cache).then((fifth) => {
                expect(transformed).to.deep.equal([]);
                expect(fifth.code).equals(fourth.code);

                // Without the last one, which is then not there to ask for the modules that it processed
                return run([ overlapping[0] ], fifth.cache);
            });
        }).then((sixth) => {
            expect(transformed.sort()).to.deep.equal([ "main.js", "run.js" ]);
            expect(codeLines(sixth.code)).contains("run('production');");
            expect(codeLines(sixth.code)).not.contains("debugOnlyCall(r);");

            return run(separate).then((seventh) => run([ separate[0] ], seventh.cache));
        }).then((last) => {
            expect(transformed.sort()).to.deep.equal([ "run.js" ]);
            expect(codeLines(last.code)).contains("run('production');");
            expect(codeLines(last.code)).not.contains("debugOnlyCall(r);");
        });
    });

    it("removes the first line of a module that follows the code of the module before it with output.compact", () => {
        const compactModules = {
            "main.js": "import { a } from './a.js';\nimport { b } from './b.js';\nexport const r = [a(), b()];\n",
            "a.js": "export const a = () => 'A';\n",
            "b.js": "//#ifdef DEBUG\nconsole.log('B_DEBUG');\n//#endif\nexport const b = () => 'B';\n"
        };

        return rollup({
            input: path.join(ROOT, "main.js"),
            plugins: [ virtualModules(compactModules, ROOT), rollupPreProc({ definitions: {}, processBundle: true }) ],
            onwarn: () => { /* ignore */ }
        }).then((bundle) => {
            return bundle.generate({ format: "es", compact: true, sourcemap: true }).then((output) => bundle.close().then(() => output.output[0]));
        }).then((chunk) => {
            // Rollup joins the modules without line breaks, so the //#ifdef of b.js followed the code of a.js
            expect(chunk.code).not.contains("#ifdef");
            expect(chunk.code).not.contains("#endif");
            expect(chunk.code).not.contains("//#:");
            expect(chunk.code).not.contains("B_DEBUG");
            expect(chunk.code).contains("const a = () => 'A';\nconst b = () => 'B';");
            const sources: string[] = chunk.map.sources;
            const bIdx = sources.indexOf(sources.filter((source) => /b\.js$/.test(source))[0]);
            expect(bIdx >= 0).equals(true);
            expect(originalPosition(chunk.map, findPosition(chunk.code, "'B'"))).to.deep.equal(sourcePosition(bIdx, compactModules["b.js"], "'B'"));
        });
    });

    it("reports a sourceGroup that contains none of the modules of the build (or whose modules do not match the include patterns), but not one whose modules are restored from the cache", () => {
        const root = createTempDir("rpp-rollup-");
        const groupModules = {
            "src/main.js": "// #ifdef DEBUG\ndebug();\n// #endif\nexport const a = 1;\n",
            "out/main.js": "// #ifdef DEBUG\ndebug();\n// #endif\nexport const a = 1;\n"
        };
        const run = (input: string, cache?: RollupCache, options?: IRollupPreProcOptions) => {
            const warnings: string[] = [];
            return rollup({
                input: path.join(root, input),
                cache,
                plugins: [ virtualModules(groupModules, root), rollupPreProc({ configFile: "preproc.json", cwd: root, sourceGroup: "src", ...options }) ],
                onwarn: (warning) => {
                    warnings.push(warning.message);
                }
            }).then((bundle) => {
                const newCache = bundle.cache;
                return bundle.close().then(() => ({ warnings, cache: newCache }));
            });
        };

        fs.mkdirSync(path.join(root, ".git"));
        fs.mkdirSync(path.join(root, "src"));
        writeConfig(root, { groups: { src: [ "./src" ] } });

        // Such as the JavaScript that tsc wrote to another folder
        return run("out/main.js").then((result) => {
            expect(result.warnings.length).equals(1);
            expect(result.warnings[0]).contains("No module of the build is in source group \"src\", so no module was processed");
            expect(result.warnings[0]).contains(path.join(root, "src"));

            return run("src/main.js");
        }).then((result) => {
            expect(result.warnings).to.deep.equal([]);

            return run("src/main.js", result.cache);
        }).then((result) => {
            expect(result.warnings).to.deep.equal([]);

            // The modules of the group do not match the include patterns
            return run("src/main.js", undefined, { include: "out/**" });
        }).then((result) => {
            expect(result.warnings.length).equals(1);
            expect(result.warnings[0]).contains("No module of the build was processed for source group \"src\": the modules of its folders (" +
                path.join(root, "src") + ") do not match the include / exclude patterns");
        }).then(() => removeTempDir(root), (e) => {
            removeTempDir(root);
            throw e;
        });
    });

    it("reports the problems as rollup warnings with the module and line", () => {
        const warnings: any[] = [];
        return rollup({
            input: path.join(ROOT, "main.js"),
            plugins: [ virtualModules({ "main.js": "export const a = 1;\n// #endfi\n// #ifdef DEBUG\nexport const b = 2;\n" }, ROOT), rollupPreProc({ definitions: {} }) ],
            onwarn: (warning) => {
                warnings.push(warning);
            }
        }).then((bundle) => bundle.close()).then(() => {
            expect(warnings.length).equals(2);
            expect(warnings.map((warning) => [ warning.plugin, warning.id, warning.loc && warning.loc.line ])).to.deep.equal([
                [ "rollup-pre-proc", path.join(ROOT, "main.js"), 2 ],
                [ "rollup-pre-proc", path.join(ROOT, "main.js"), 3 ]
            ]);
            expect(warnings[0].message).contains("Unknown/Unsupported directive [endfi]");
            expect(warnings[1].message).contains("#ifdef is not closed by an #endif");
        });
    });

    it("fails the build for an invalid #if expression, with the module and line", () => {
        return rollup({
            input: path.join(ROOT, "main.js"),
            plugins: [ virtualModules({ "main.js": "export const a = 1;\n// # if you need this, enable it\nexport const b = 2;\n" }, ROOT), rollupPreProc({ definitions: {} }) ],
            onwarn: () => { /* ignore */ }
        }).then(() => {
            throw new Error("The build did not fail");
        }, (err) => {
            expect(err.plugin).equals("rollup-pre-proc");
            expect(err.id).equals(path.join(ROOT, "main.js"));
            expect(err.loc && err.loc.line).equals(2);
            expect(err.message).contains("Invalid #if expression [you need this, enable it]");
        });
    });
});
