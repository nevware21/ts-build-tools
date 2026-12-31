/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { throwError } from "@nevware21/ts-utils";

/**
 * @internal
 * Loads the CLI bundle (`dist/bin/ts-preproc.js`, which includes the group processing and fast-glob) and
 * returns its `preProcess`. The ES module builds use loadCliEsm in place of this module (see
 * rollup.config.js), so they do not refer to the CLI bundle and bundlers do not include it.
 */
export function loadCli(): (cwd: string, cmdArgs: string[]) => void {
    if (typeof require !== "function") {
        throwError("!!! preProcess is only supported by the CommonJS builds of @nevware21/ts-preproc");
    }

    // Relative to the dist/es5/main (or dist/es6/main) folder of the package
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require("../../bin/ts-preproc.js").preProcess;
}
