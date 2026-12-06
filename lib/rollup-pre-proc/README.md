<h1 align="center">@nevware21/rollup-pre-proc</h1>
<h2 align="center">Rollup plugin for in-memory ts-preproc preprocessing with source map support</h2>

![GitHub Workflow Status (main)](https://img.shields.io/github/actions/workflow/status/nevware21/ts-build-tools/ci.yml?branch=main)
[![npm version](https://badge.fury.io/js/%40nevware21%2Frollup-pre-proc.svg)](https://badge.fury.io/js/%40nevware21%2Frollup-pre-proc)
[![downloads](https://img.shields.io/npm/dt/%40nevware21/rollup-pre-proc.svg)](https://www.npmjs.com/package/%40nevware21/rollup-pre-proc)
[![downloads](https://img.shields.io/npm/dm/%40nevware21/rollup-pre-proc.svg)](https://www.npmjs.com/package/%40nevware21/rollup-pre-proc)

## Description

This package is a [Rollup](https://rollupjs.org/) plugin that applies [`@nevware21/ts-preproc`](../pre-proc/README.md)
preprocessing directives **in memory** during the rollup build — no files on disk are ever modified.

Preprocessing directives (such as `//# ifdef`, `//# if`, `//# else`, `//# endif`) are evaluated against a set of
defined symbols and the code in excluded blocks is either **commented out** (the default, matching ts-preproc's
standard output) or **completely removed** (opt-in, for producing clean bundles without any preprocessing artifacts).
In both cases the **source map is kept accurate** — the plugin uses [MagicString](https://github.com/Rich-Harris/magic-string),
the same library used by rollup itself, to track character positions and generate a correct map.

The plugin integrates at two optional points in the rollup pipeline:

| Hook | Option | Default | Purpose |
|---|---|---|---|
| `transform` | `processFiles` | `true` | Process each source module as it is loaded |
| `renderChunk` | `processBundle` | `false` | Process the fully assembled bundle |

Both hooks can be active at the same time. Enabling `processBundle` is useful when you have a single-entry bundle
and want all directives (including any that came from dependencies) resolved in one pass over the final output.

> **Directive syntax** — For the full list of supported directives (`//# ifdef`, `//# ifndef`, `//# if`, `//# elif`,
> `//# else`, `//# endif`, `//# define`, `//# undef`) and their semantics, see the
> [@nevware21/ts-preproc README](../pre-proc/README.md).

---

## Installation

```bash
npm install --save-dev @nevware21/rollup-pre-proc
```

`rollup` must be installed separately as a peer dependency (version ≥ 3 and < 5).

---

## Quick start

```js
// rollup.config.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";

export default {
  input: "src/index.ts",
  output: { file: "dist/bundle.js", format: "cjs", sourcemap: true },
  plugins: [
    rollupPreProc({
      definitions: { PRODUCTION: true }
    })
  ]
};
```

Any source file containing a `//# ifdef PRODUCTION` block will have its excluded content commented out (or removed)
before the rest of the rollup pipeline sees it, while the source map correctly tracks the original lines.

---

## Plugin options (`IRollupPreProcOptions`)

```ts
interface IRollupPreProcOptions {
  // ----- Definitions --------------------------------------------------------

  /** Path to a ts-preproc JSON config file. */
  configFile?: string;

  /**
   * Working directory used to resolve `configFile` and the config file's
   * `repoRoot` (default: process.cwd()).
   */
  cwd?: string;

  /**
   * Source group name from the config file's `groups` map. When set, only
   * modules inside that group's folders are processed by the `transform` hook
   * (in addition to `include` / `exclude`). Requires `configFile`.
   * See "Limiting processing to a source group" below.
   */
  sourceGroup?: string;

  /**
   * Definition group(s) to load from the config file's `definitions` map.
   * Single string, comma-separated string, or string array.
   * Falls back to the `default.definition` field when omitted.
   */
  definitionGroups?: string | string[];

  /**
   * Inline symbol definitions. Keys are symbol names; values can be `true`,
   * a number, a string, or any JSON-compatible value (used in `//# if` expressions).
   * These are merged on top of config-file definitions and take priority.
   */
  definitions?: { [key: string]: any };

  // ----- Processing scope ---------------------------------------------------

  /** Process individual source files via the `transform` hook. Default: true. */
  processFiles?: boolean;

  /** Process the assembled bundle via the `renderChunk` hook. Default: false. */
  processBundle?: boolean;

  // ----- File filtering (only applies when processFiles is true) -------------

  /**
   * File patterns to include. Accepts glob strings, RegExp, or arrays.
   * Default: ["**\/*.ts", "**\/*.tsx", "**\/*.js", "**\/*.jsx"]
   */
  include?: string | RegExp | ReadonlyArray<string | RegExp>;

  /** File patterns to exclude. */
  exclude?: string | RegExp | ReadonlyArray<string | RegExp>;

  // ----- Output behaviour ---------------------------------------------------

  /**
   * Controls how excluded block content is handled in the output.
   *
   * false (default) — Excluded lines are commented out with a `//#:` prefix,
   *   matching the standard ts-preproc output. The original code structure is
   *   preserved and can be inspected or restored.
   *
   * true — Excluded lines AND all preprocessor directive lines (`//# ifdef`,
   *   `//# endif`, etc.) are completely removed from the output.
   *   Use this when you need a clean bundle with no preprocessing artifacts,
   *   for example as a final validation pass in a CI build.
   *
   * NOTE: Remove mode only applies to the in-memory bundle output and never
   * touches source files on disk. The ts-preproc CLI does not support removal
   * because permanently stripping lines from source files is destructive and
   * irreversible. Removal is only safe and appropriate when operating on a
   * transient in-memory copy of the code, as this plugin does.
   */
  removeExcluded?: boolean;
}
```

---

## Defining symbols

### Inline definitions

Pass symbols directly via the `definitions` option. Any JSON-compatible value is accepted.
Use `true` for simple presence checks (`//# ifdef`); use numbers or strings for expression checks (`//# if`).

```js
rollupPreProc({
  definitions: {
    PRODUCTION: true,   // presence check
    VERSION: 3,         // numeric expression
    BUILD_TARGET: "esm" // string expression
  }
})
```

### Config file

The plugin accepts the same JSON configuration format as the `ts-preproc` CLI.
This lets you share a single config between the CLI (for file-based preprocessing)
and the rollup plugin (for in-memory bundle preprocessing).

```json
// preproc.config.json
{
    "default": {
        "group": "src",
        "definition": "prod"   // comma-separated group names loaded by default
    },
    "groups": {
        "src": ["./lib/src"]
    },
    "definitions": {
        "prod": {
            "PRODUCTION": true
        },
        "debug": {
            "DEBUG": true,
            "LOG_LEVEL": 3
        }
    }
}
```

```js
// rollup.config.js
rollupPreProc({
  configFile: "preproc.config.json",
  // definitionGroups: "debug"   ← override the default group
})
```

Config file definitions are loaded first; any `definitions` passed directly to the plugin are
merged on top and take priority.

### Limiting processing to a source group

The config file's `groups` map lists the folders that the `ts-preproc` CLI processes for each
source group. Pass `sourceGroup` to limit the plugin's per-file processing to the same folders:

```js
// rollup.config.js
rollupPreProc({
  configFile: "preproc.config.json",
  sourceGroup: "src"   // only modules under ./lib/src are processed
})
```

- As with the CLI, the folders are relative to the config file's `repoRoot`, which is resolved
  against `cwd` (default: `process.cwd()`). When the config has no `repoRoot`, the folders are
  relative to the enclosing git repo root.
- Files must also match the `include` / `exclude` filters.
- Unlike the CLI, the plugin does **not** fall back to the config's `default.group`: when
  `sourceGroup` is not set, every file matching `include` / `exclude` is processed.
- An error is thrown if `sourceGroup` is set without a `configFile`, or if the group is not
  defined in the config file.
- It only affects per-file processing; bundle processing (`processBundle`) always processes the
  whole chunk.

---

## Comment-out mode (default)

When `removeExcluded` is `false` (the default), excluded lines are commented out with a `//#:` prefix,
exactly matching ts-preproc's standard file-based output:

**Source:**
```ts
//# ifdef DEBUG
import { logger } from "./debug-logger";
//# endif

export function greet(name: string) {
  //# ifdef DEBUG
  logger.trace("greet called with", name);
  //# endif
  return `Hello, ${name}!`;
}
```

**Transformed output (DEBUG not defined):**
```ts
//# ifdef DEBUG
//#: (!DEBUG) import { logger } from "./debug-logger";
//# endif

export function greet(name: string) {
  //# ifdef DEBUG
  //#: (!DEBUG)   logger.trace("greet called with", name);
  //# endif
  return `Hello, ${name}!`;
}
```

The original code structure is preserved — only the content lines are commented out.
This makes it easy to inspect what was excluded and why.

---

## Remove mode (`removeExcluded: true`)

When `removeExcluded` is `true`, both the excluded content lines **and** all preprocessor
directive lines (`//# ifdef`, `//# else`, `//# endif`, `//# define`, etc.) are deleted from
the output. The result is a clean bundle with no preprocessing artifacts.

**Source:**
```ts
//# ifdef DEBUG
import { logger } from "./debug-logger";
//# else
const logger = null;
//# endif

export function greet(name: string) {
  //# ifdef DEBUG
  logger.trace("greet called with", name);
  //# endif
  return `Hello, ${name}!`;
}
```

**Transformed output (DEBUG not defined):**
```ts
const logger = null;

export function greet(name: string) {
  return `Hello, ${name}!`;
}
```

> **Why remove mode is plugin-only**
>
> The `ts-preproc` CLI deliberately does not support removal because it operates on your
> **source files on disk**. Permanently deleting lines from source files is destructive and
> irreversible — if the wrong definitions are active, or the tool is run twice, original
> code is silently lost with no way to recover it without source control.
>
> This plugin operates on a **transient in-memory copy** of the source that rollup creates
> during the build. Nothing on disk changes, so removal is safe. Use `removeExcluded: true`
> when you need a clean bundle output — for example as a final validation pass in CI — not
> as a preprocessing step that touches source files.

---

## Using both `ts-preproc` and this plugin

It is valid and intentional to use the `ts-preproc` CLI and this plugin in the same project.
The CLI is typically used to pre-process TypeScript source files before compilation (e.g. to
hide debug imports from the TypeScript compiler), while the plugin is used to resolve any
remaining directives during the rollup bundle step.

The plugin handles already-processed input gracefully. At the start of every file or chunk
pass, `undefSrc()` is called automatically to strip any `//#:` comment-out markers left by
a previous ts-preproc run, restoring the original clean source before the plugin's own
definitions are applied.

### Scenario matrix

| Source state | Plugin `removeExcluded` | Result |
|---|---|---|
| Clean (never processed by ts-preproc) | `false` | Normal comment-out pass |
| Clean | `true` | Normal remove pass |
| Pre-processed by ts-preproc (has `//#:` markers) | `false` | Markers stripped, plugin definitions applied, new `//#:` markers emitted |
| Pre-processed by ts-preproc (has `//#:` markers) | `true` | Markers stripped, plugin definitions applied, excluded lines and all directives removed from output |

**The plugin's definitions are always authoritative.** Regardless of what ts-preproc wrote
to the files, the plugin re-evaluates all directives from scratch using its own configured
definition set. If the same definitions are used in both tools the result is identical to a
single-pass run; if different definitions are used the plugin's definitions win.

### Same definitions in both tools (idempotent)

```
Source file → ts-preproc (DEBUG not defined) → file with //#: markers
                                                      ↓
                                          rollupPreProc (DEBUG not defined)
                                                      ↓
                                    Bundle identical to single-pass result
```

`undefSrc` strips the markers, `convertFile` re-applies the same exclusions, and the output
is identical to what the plugin would have produced from the original source.

### Different definitions between the two tools

```
Source file → ts-preproc (prod definitions) → file with //#: markers for prod
                                                          ↓
                                          rollupPreProc (debug definitions)
                                                          ↓
                               Bundle reflects debug definitions (prod markers discarded)
```

The `//#:` markers written by ts-preproc are stripped, and the plugin applies its own
(different) definitions. This means you can safely use ts-preproc for development-time
source management with one set of definitions and the plugin with a different set for
the final bundle, without conflict.

### Source map consideration when mixing both tools

When ts-preproc has modified files on disk (adding `//#:` markers), the actual file content
differs from the clean source. The plugin restores the content via `undefSrc` before
constructing its MagicString, so the source map emitted by the plugin maps back to the
**restored** (clean) content rather than to the on-disk ts-preproc-modified file. In
practice this is transparent because line numbers are unchanged by comment-out markers, but
it is worth noting if you rely on byte-precise source map positions.

### What not to do

- **Do not use ts-preproc's remove mode from source files** — ts-preproc has no removal
  option for this reason. The CLI only comments out excluded blocks, preserving the
  original structure so it can be restored at any time.
- **Do not mix file-based removal (external tooling) with the plugin** — if some external
  tool has permanently deleted lines from source files, the plugin cannot restore them and
  will process whatever remains. Ensure the plugin always receives either the original clean
  source or the ts-preproc comment-out format.

---

## Source map support

Source maps are always generated when a file is transformed. The plugin uses
[MagicString](https://github.com/Rich-Harris/magic-string) internally to track the
exact character positions of every change, so the map produced is accurate at the
character level (`hires: true`).

The returned map includes `sourcesContent` so that tools that consume the map
(debuggers, coverage reporters) can show the original source inline.

Rollup composes this map with maps from other plugins automatically, so no additional
configuration is needed — just ensure `sourcemap: true` is set in your rollup output options.

---

## Processing individual files vs. the bundle

### Per-file processing (`processFiles: true`, the default)

Each source module is preprocessed as it enters rollup's module graph. This is the most
accurate mode — each file's source map is resolved independently against the original
file path.

```js
rollupPreProc({
  definitions: { DEBUG: false },
  processFiles: true  // default
})
```

### Bundle-level processing (`processBundle: true`)

The fully assembled bundle is processed after all transforms and tree-shaking are complete.
This is useful when:

- You want to strip directives from third-party code or dependency output
- You are bundling a single-file output and want a single pass over the final result
- You use `processFiles: false` to skip per-file processing and handle everything at the bundle level

```js
rollupPreProc({
  definitions: { PRODUCTION: true },
  processFiles: false,   // skip per-file
  processBundle: true    // process the assembled bundle
})
```

Both can be active simultaneously:

```js
rollupPreProc({
  definitions: { PRODUCTION: true },
  processFiles: true,
  processBundle: true
})
```

---

## File filtering

By default the plugin transforms `.ts`, `.tsx`, `.js`, and `.jsx` files.
Use `include` and `exclude` to refine which files are processed (these only affect the
`transform` hook; `renderChunk` always processes the whole bundle string).

```js
rollupPreProc({
  definitions: { DEBUG: true },
  // Only process files in the src/ directory
  include: ["src/**/*.ts", "src/**/*.tsx"],
  // Never process generated files
  exclude: ["src/**/*.generated.ts"]
})
```

Patterns follow the same format accepted by [`@rollup/pluginutils` `createFilter`](https://github.com/rollup/plugins/tree/master/packages/pluginutils#createfilter),
which supports glob strings and `RegExp` instances.

To reuse the folders defined for a source group in a `ts-preproc` config file, use the
`sourceGroup` option instead (see [Limiting processing to a source group](#limiting-processing-to-a-source-group)).

---

## Complete examples

### Production build — remove all debug code

```js
// rollup.config.prod.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";
import typescript from "@rollup/plugin-typescript";
import { nodeResolve } from "@rollup/plugin-node-resolve";

export default {
  input: "src/index.ts",
  output: {
    file: "dist/bundle.prod.js",
    format: "esm",
    sourcemap: true
  },
  plugins: [
    rollupPreProc({
      definitions: { PRODUCTION: true },
      removeExcluded: true   // clean output, no //#: artifacts
    }),
    typescript(),
    nodeResolve()
  ]
};
```

### Debug build — keep debug code, comment out production-only sections

```js
// rollup.config.debug.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";
import typescript from "@rollup/plugin-typescript";

export default {
  input: "src/index.ts",
  output: {
    file: "dist/bundle.debug.js",
    format: "esm",
    sourcemap: true
  },
  plugins: [
    rollupPreProc({
      definitions: { DEBUG: true, LOG_LEVEL: 3 }
      // removeExcluded: false  ← default; production-only blocks are commented out
    }),
    typescript()
  ]
};
```

### Using a shared config file

```js
// rollup.config.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";
import typescript from "@rollup/plugin-typescript";

export default {
  input: "src/index.ts",
  output: { file: "dist/bundle.js", format: "cjs", sourcemap: true },
  plugins: [
    rollupPreProc({
      configFile: "preproc.config.json",
      definitionGroups: process.env.BUILD === "debug" ? "debug" : "prod",
      removeExcluded: process.env.BUILD !== "debug"
    }),
    typescript()
  ]
};
```

### Bundle-level validation pass

A common pattern is to use per-file comment-out mode during development (so your IDE
still shows the excluded code), and then add a second bundle-level remove pass in CI to
verify that the final output is clean:

```js
// rollup.config.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";

export default {
  input: "src/index.ts",
  output: { file: "dist/bundle.js", format: "esm", sourcemap: true },
  plugins: [
    // Per-file pass: comment out excluded blocks for intermediate files
    rollupPreProc({
      definitions: { PRODUCTION: true },
      processFiles: true,
      processBundle: false
    }),
    // Bundle pass: strip all remaining directive artifacts from the final output
    rollupPreProc({
      definitions: { PRODUCTION: true },
      processFiles: false,
      processBundle: true,
      removeExcluded: true
    })
  ]
};
```

---

## Low-level API

The plugin also exports the underlying processing functions for use in custom tooling:

```ts
import { processSource, buildContext } from "@nevware21/rollup-pre-proc";

// Build a context from options
const ctx = buildContext({ definitions: { DEBUG: true } });

// Process a source string directly
const result = processSource(myCode, { definitions: { DEBUG: true } }, "my-file.ts");
if (result) {
  console.log(result.code);  // transformed code
  console.log(result.map);   // MagicString source map
}
```

---

## Relationship to `@nevware21/ts-preproc`

| | `@nevware21/ts-preproc` | `@nevware21/rollup-pre-proc` |
|---|---|---|
| **Operation** | Modifies `.ts` files on disk | Processes source strings in memory |
| **Integration** | CLI / npm script | Rollup plugin |
| **Source maps** | N/A (source files are modified) | Maintained via MagicString |
| **Config format** | Same JSON config file | Same JSON config file |
| **Directive syntax** | `//# ifdef` etc. | Same |
| **Comment-out output** | `//#: (NAME) ...` prefix | Same |
| **Remove mode** | Not supported — destructive on source files | `removeExcluded: true` (in-memory only) |
| **Restore** | `ts-preproc-restore` CLI | `undefSrc()` (automatic on each pass) |

Both packages share the same directive syntax and config file format, so you can use
`ts-preproc` to pre-process source files during development and `rollup-pre-proc` to
apply the same logic during bundling without any configuration duplication.

---

## License

MIT — see [LICENSE](../../LICENSE)
