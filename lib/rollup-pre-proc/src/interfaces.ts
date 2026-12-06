/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * Options for the rollup-pre-proc plugin.
 */
export interface IRollupPreProcOptions {
    /**
     * Path to a ts-preproc JSON config file. Supports the same JSON format used by
     * the ts-preproc CLI, including `definitions`, `groups`, and `default` sections.
     */
    configFile?: string;

    /**
     * Working directory used to resolve `configFile` and the config file's `repoRoot`.
     * Defaults to `process.cwd()`.
     */
    cwd?: string;

    /**
     * Source group name to look up in the config file's `groups` map. When set, the
     * `transform` hook only processes modules located inside the folders listed for this
     * group (in addition to the `include` / `exclude` filters).
     *
     * As with the ts-preproc CLI, the group folders are relative to the config file's
     * `repoRoot` (resolved against `cwd`), or to the enclosing git repo root when the
     * config file does not define a `repoRoot`.
     *
     * Requires `configFile`; an error is thrown when the group is not defined in the config.
     * Unlike the CLI, this does not fall back to the config's `default.group`, so all files
     * matching `include` / `exclude` are processed when this is not set. It has no effect on
     * bundle processing (`processBundle`).
     */
    sourceGroup?: string;

    /**
     * Definition group name(s) to load from the config file's `definitions` map.
     * May be a single string, a comma-separated string, or an array of strings.
     * When omitted, falls back to the `default.definition` field in the config file.
     */
    definitionGroups?: string | string[];

    /**
     * Symbol definitions applied directly by the plugin. Keys are symbol names and
     * values are their runtime values (`true` for simple presence checks, or any
     * JSON-compatible value for expression checks like `//# if VERSION > 2`).
     *
     * When a `configFile` is also provided, these definitions are merged on top of
     * config-file definitions, so they take priority.
     */
    definitions?: { [key: string]: any };

    /**
     * When `true`, apply preprocessing to individual source files via rollup's
     * `transform` hook. Default: `true`.
     */
    processFiles?: boolean;

    /**
     * When `true`, apply preprocessing to the fully assembled bundle via rollup's
     * `renderChunk` hook. Default: `false`.
     */
    processBundle?: boolean;

    /**
     * File patterns to include when `processFiles` is `true`.
     * Accepts strings (glob patterns), `RegExp` instances, or arrays of either.
     * Default: `['**‌/*.ts', '**‌/*.tsx', '**‌/*.js', '**‌/*.jsx']`
     */
    include?: string | RegExp | ReadonlyArray<string | RegExp>;

    /**
     * File patterns to exclude when `processFiles` is `true`.
     */
    exclude?: string | RegExp | ReadonlyArray<string | RegExp>;

    /**
     * Controls how code in excluded (`//# ifdef`-disabled) blocks is handled.
     *
     * - `false` (default): Excluded lines are commented out with a `//#:` prefix,
     *   preserving the original structure for later restoration or inspection.
     * - `true`: Excluded lines and all preprocessor directive lines (`//# ifdef`,
     *   `//# endif`, etc.) are completely removed from the output.
     *
     * **Note:** Removal mode is irreversible within the plugin pipeline — use it
     * only when a clean output without any preprocessing artifacts is required.
     * This option is specifically designed to support validation workflows where
     * the final bundle must not contain any preprocessor comments.
     */
    removeExcluded?: boolean;
}
