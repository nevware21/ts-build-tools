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
 * The loadCli of the ES module builds (see rollup.config.js), which cannot load the CommonJS CLI
 * bundle: it does not refer to it, so bundlers of these builds do not include it.
 */
export function loadCli(): (cwd: string, cmdArgs: string[]) => void {
    throwError("!!! preProcess is only supported by the CommonJS builds of @nevware21/ts-preproc");
}
