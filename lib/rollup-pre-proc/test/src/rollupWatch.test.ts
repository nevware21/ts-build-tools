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
import { watch, Plugin, RollupWatcher, RollupWatcherEvent } from "rollup";
import typescript from "rollup-plugin-typescript2";
import { rollupPreProc } from "../../src/index";
import { createTempDir, removeTempDir, writeConfig } from "./testUtils";

/**
 * The result of a watch build: its output, or the error that failed it.
 */
interface IBuildResult {
    code?: string;
    error?: any;
}

/**
 * Returns a check of a build result: it succeeded, and its output contains each text.
 */
function hasCode(...texts: string[]): (result: IBuildResult) => boolean {
    return (result) => !result.error && texts.every((text) => result.code.indexOf(text) !== -1);
}

describe("rollup watch", function () {
    // Each wait for a build fails after 20 seconds
    this.timeout(120000);

    let dir: string;
    let watcher: RollupWatcher;

    // Writes the last change again (see changeLater), and whether rollup reported a change after it
    let lastChange: () => void = null;
    let changeReported = false;

    // The timers of the waits for a build, cleared after each test (also when it timed out)
    let timers: any[] = [];

    beforeEach(() => {
        lastChange = null;
        changeReported = false;
        timers = [];
        dir = createTempDir("rpp-watch-");
        fs.mkdirSync(path.join(dir, ".git"));
        fs.mkdirSync(path.join(dir, "src"));
    });

    afterEach(() => {
        // So nothing is written into the folder once it is removed
        timers.forEach((timer) => {
            clearTimeout(timer);
            clearInterval(timer);
        });
        timers = [];
        lastChange = null;

        const closing = watcher ? watcher.close() : Promise.resolve();
        watcher = null;

        // Also when closing fails
        return Promise.resolve(closing).then(() => removeTempDir(dir), (e) => {
            removeTempDir(dir);
            throw e;
        });
    });

    /**
     * Starts watching, and returns a function that waits for a build whose result matches. It skips
     * the builds that do not match, such as one that rollup repeats when it watches a changed file
     * again (as it can on Linux), and fails after 20 seconds, listing them. When no build ends within
     * 3 seconds and rollup did not report a change, it writes the last change again, in case the
     * watcher missed it (such as a change made before the watcher of the file was ready, on a busy
     * machine); a change that rollup reported is not written again, so a plugin that ignores it fails.
     * @param before - The plugins before the rollup-pre-proc plugin
     * @param after - The plugins after the rollup-pre-proc plugin
     * @param input - The name of the input module
     */
    function startWatch(before: Plugin[] = [], after: Plugin[] = [], input = "src/main.js"): (matches: (result: IBuildResult) => boolean, what: string) => Promise<IBuildResult> {
        const outFile = path.join(dir, "out/main.js");
        const results: IBuildResult[] = [];
        let ends = 0;
        let waiter: { matches: (result: IBuildResult) => boolean, seen: IBuildResult[], resolve: (result: IBuildResult) => void } = null;
        const check = () => {
            while (waiter && results.length) {
                const result = results.shift();
                waiter.seen.push(result);
                if (waiter.matches(result)) {
                    const resolve = waiter.resolve;
                    waiter = null;
                    resolve(result);
                }
            }
        };

        watcher = watch({
            input: path.join(dir, input),
            output: { file: outFile, format: "es" },
            plugins: [ ...before, rollupPreProc({ configFile: "preproc.json", cwd: dir, sourceGroup: "src" }), ...after ],
            onwarn: () => { /* ignore */ },
            watch: { buildDelay: 50, clearScreen: false }
        });

        watcher.on("change", () => {
            changeReported = true;
        });

        // Each run ends with an END event, also after an ERROR event
        let runError: any = null;
        watcher.on("event", (event: RollupWatcherEvent) => {
            if (event.code === "START") {
                runError = null;
            } else if (event.code === "BUNDLE_END") {
                event.result.close();
            } else if (event.code === "ERROR") {
                if (event.result) {
                    event.result.close();
                }

                runError = event.error;
            } else if (event.code === "END") {
                ends++;
                results.push(runError ? { error: runError } : { code: fs.readFileSync(outFile, "utf8") });
                check();
            }
        });

        return (matches, what) => new Promise<IBuildResult>((resolve, reject) => {
            const seen: IBuildResult[] = [];
            let lastEnds = ends;
            const retry = setInterval(() => {
                if (ends === lastEnds && lastChange && !changeReported) {
                    lastChange();
                }

                lastEnds = ends;
            }, 3000);
            timers.push(retry);
            const timer = setTimeout(() => {
                clearInterval(retry);
                waiter = null;
                reject(new Error("No build " + what + " in 20 seconds, the builds were: " +
                    JSON.stringify(seen.map((result) => result.error ? "Error: " + result.error.message : result.code))));
            }, 20000);
            timers.push(timer);

            waiter = {
                matches,
                seen,
                resolve: (result) => {
                    clearTimeout(timer);
                    clearInterval(retry);
                    resolve(result);
                }
            };
            check();
        });
    }

    /**
     * Changes a file after a short delay, so the watcher sees it as a change after the last build.
     */
    function changeLater(name: string, content: string | object): Promise<void> {
        // The timer is cleared after the test (as the waits for a build are), which then leaves the
        // promise pending, so the change is not written once the folder is removed
        return new Promise<void>((resolve) => {
            timers.push(setTimeout(resolve, 300));
        }).then(() => {
            lastChange = () => {
                changeReported = false;
                if (typeof content === "string") {
                    fs.writeFileSync(path.join(dir, name), content);
                } else {
                    writeConfig(dir, content);
                }
            };

            lastChange();
        });
    }

    it("re-processes the modules when the config file or a module changes", () => {
        writeConfig(dir, { default: { definition: "debug" }, groups: { src: [ "./src" ] }, definitions: { debug: { DEBUG: true }, prod: {} } });
        fs.writeFileSync(path.join(dir, "src/main.js"), "// #ifdef DEBUG\nconsole.log(\"debug\");\n// #endif\nexport const x = 1;\n");

        const waitForBuild = startWatch();
        return waitForBuild((build) => hasCode("console.log(\"debug\");")(build) && build.code.indexOf("//#:") === -1, "with the debug code").then(() => {
            // The config file changes the definitions
            return changeLater("preproc.json", { default: { definition: "prod" }, groups: { src: [ "./src" ] }, definitions: { debug: { DEBUG: true }, prod: {} } })
                .then(() => waitForBuild(hasCode("//#:(!DEBUG) console.log(\"debug\");"), "with the debug code commented out"));
        }).then((result) => {
            expect(result.code).contains("x = 1");

            // A module changes
            // (also with a block that is excluded, so the result shows that the module was processed)
            return changeLater("src/main.js", "// #ifndef DEBUG\nconsole.log(\"release\");\n// #endif\n// #ifdef DEBUG\nconsole.log(\"dbg2\");\n// #endif\nexport const x = 2;\n")
                .then(() => waitForBuild(hasCode("x = 2"), "of the changed module"));
        }).then((result) => {
            expect(result.code).contains("console.log(\"release\");");
            expect(result.code).not.contains("//#:(!DEBUG) console.log(\"release\");");
            expect(result.code).contains("//#:(!DEBUG) console.log(\"dbg2\");");

            // A broken config file fails the build
            return changeLater("preproc.json", "{ \"groups\": ")
                .then(() => waitForBuild((build) => !!build.error, "that fails"));
        }).then((result) => {
            expect(result.error.message).contains("Unable to parse config file");

            // Fixing it builds again
            return changeLater("preproc.json", { default: { definition: "debug" }, groups: { src: [ "./src" ] }, definitions: { debug: { DEBUG: true } } })
                .then(() => waitForBuild(hasCode("//#:(!DEBUG) console.log(\"release\");"), "with the release code commented out"));
        }).then((result) => {
            expect(result.code).contains("//#:(!DEBUG) console.log(\"release\");");
            expect(result.code).contains("console.log(\"dbg2\");");
            expect(result.code).not.contains("//#:(!DEBUG) console.log(\"dbg2\");");
            expect(result.code).contains("x = 2");
        });
    });

    it("builds again when a config file that was invalid from the start is fixed, also when an earlier plugin loads a module", () => {
        writeConfig(dir, "{ \"groups\": ");
        fs.writeFileSync(path.join(dir, "src/main.js"), "// #ifdef DEBUG\nconsole.log(\"debug\");\n// #endif\nexport const x = 1;\n");

        // Its sequential buildStart hook fails the build before the one of the rollup-pre-proc plugin is called
        const loader: Plugin = {
            name: "loader",
            buildStart: {
                sequential: true,
                handler() {
                    return this.load({ id: path.join(dir, "src/main.js") }).then(() => { /* loaded */ });
                }
            }
        };

        const waitForBuild = startWatch([ loader ]);
        return waitForBuild((build) => !!build.error, "that fails").then((result) => {
            expect(result.error.message).contains("Unable to parse config file");
            return changeLater("preproc.json", { default: { definition: "prod" }, groups: { src: [ "./src" ] }, definitions: { prod: {} } })
                .then(() => waitForBuild(hasCode("//#:(!DEBUG) console.log(\"debug\");"), "with the debug code commented out"));
        }).then((result) => {
            expect(result.code).contains("x = 1");
        });
    });

    it("builds again with rollup-plugin-typescript2 when a module changes, also when another one does not compile with all of its blocks", () => {
        // rollup-plugin-typescript2 type-checks all of the modules at the end of each build, and reads the
        // ones that rollup did not transform again from disk
        writeConfig(dir, { default: { definition: "prod" }, groups: { src: [ "./src" ] }, definitions: { prod: {}, debug: { DEBUG: true } } });
        fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({
            compilerOptions: { target: "ES2017", module: "ESNext", moduleResolution: "node", strict: true, sourceMap: true },
            include: [ "src/**/*.ts" ]
        }));
        fs.writeFileSync(path.join(dir, "src/mode.ts"), "//# ifdef DEBUG\nexport const mode: string = \"debug\";\n//# else\nexport const mode: string = \"release\";\n//# endif\n");
        const main = (value: number) => "import { mode } from \"./mode\";\nexport const x = " + value + ";\nconsole.log(mode);\n";
        fs.writeFileSync(path.join(dir, "src/main.ts"), main(1));

        const rpt2 = typescript({ cwd: dir, tsconfig: path.join(dir, "tsconfig.json"), cacheRoot: path.join(dir, ".rpt2_cache"), clean: true });
        const waitForBuild = startWatch([], [ rpt2 ], "src/main.ts");
        return waitForBuild(hasCode("x = 1", "\nconst mode = \"release\";"), "of the first version").then(() => {
            return changeLater("src/main.ts", main(2))
                .then(() => waitForBuild(hasCode("x = 2", "\nconst mode = \"release\";"), "of the second version"));
        }).then(() => {
            return changeLater("src/main.ts", main(3))
                .then(() => waitForBuild(hasCode("x = 3", "\nconst mode = \"release\";"), "of the third version"));
        }).then(() => {
            // Also with the other branch
            return changeLater("preproc.json", { default: { definition: "debug" }, groups: { src: [ "./src" ] }, definitions: { prod: {}, debug: { DEBUG: true } } })
                .then(() => waitForBuild(hasCode("x = 3", "\nconst mode = \"debug\";"), "with the debug code"));
        }).then(() => {
            return changeLater("src/main.ts", main(4))
                .then(() => waitForBuild(hasCode("x = 4", "\nconst mode = \"debug\";"), "of the fourth version"));
        });
    });
});
