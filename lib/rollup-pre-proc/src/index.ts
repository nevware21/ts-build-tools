/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import type { Plugin } from "rollup";
import { createFilter } from "@rollup/pluginutils";
import { isInFolders, processSource, resolveSourceGroupFolders } from "./processSource";
import { IRollupPreProcOptions } from "./interfaces";

export type { IRollupPreProcOptions };
export { buildContext, processSource } from "./processSource";

const DEFAULT_INCLUDE = ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx"];

/**
 * Creates a rollup plugin that applies ts-preproc `//# ifdef / ifndef / if / else / elif / endif`
 * directives in memory during the rollup build.
 *
 * The plugin supports two processing modes (both can be active simultaneously):
 * - **Per-file** (`processFiles`, default on): applies directives via the `transform` hook
 *   as each source module is loaded. Source maps are maintained accurately per file.
 * - **Bundle** (`processBundle`, default off): applies directives via the `renderChunk`
 *   hook after the full bundle has been assembled.
 *
 * Definitions can be supplied directly via `options.definitions`, loaded from a
 * ts-preproc JSON config file via `options.configFile`, or both (direct definitions
 * override config-file values). When `options.sourceGroup` is set, per-file processing
 * is limited to the folders listed for that group in the config file's `groups` map.
 *
 * @example
 * ```js
 * // rollup.config.js
 * import { rollupPreProc } from '@nevware21/rollup-pre-proc';
 *
 * export default {
 *   plugins: [
 *     rollupPreProc({
 *       definitions: { DEBUG: true },
 *       removeExcluded: false   // default: comment out excluded blocks
 *     })
 *   ]
 * };
 * ```
 */
export function rollupPreProc(options: IRollupPreProcOptions = {}): Plugin {
    const processFiles = options.processFiles !== false;
    const processBundle = options.processBundle === true;

    const filter = createFilter(
        options.include || DEFAULT_INCLUDE,
        options.exclude
    );

    // Folders of the configured sourceGroup; `undefined` until resolved, `null` when no sourceGroup is set.
    // Resolved lazily (and re-resolved on each build) so config file changes are picked up in watch mode.
    let groupFolders: string[] | null | undefined;

    function inSourceGroup(id: string): boolean {
        if (groupFolders === undefined) {
            groupFolders = resolveSourceGroupFolders(options);
        }

        return !groupFolders || isInFolders(id, groupFolders);
    }

    return {
        name: "rollup-pre-proc",

        buildStart() {
            groupFolders = undefined;
        },

        transform(code: string, id: string) {
            if (!processFiles) {
                return null;
            }
            if (!filter(id) || !inSourceGroup(id)) {
                return null;
            }
            return processSource(code, options, id);
        },

        renderChunk(code: string, chunk: any) {
            if (!processBundle) {
                return null;
            }
            return processSource(code, options, chunk.fileName);
        }
    };
}
