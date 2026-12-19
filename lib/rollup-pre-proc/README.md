<h1 align="center">@nevware21/rollup-pre-proc</h1>
<h2 align="center">Rollup plugin for in-memory ts-preproc preprocessing with source map support</h2>

![GitHub Workflow Status (main)](https://img.shields.io/github/actions/workflow/status/nevware21/ts-build-tools/ci.yml?branch=main)
[![npm version](https://badge.fury.io/js/%40nevware21%2Frollup-pre-proc.svg)](https://badge.fury.io/js/%40nevware21%2Frollup-pre-proc)
[![downloads](https://img.shields.io/npm/dt/%40nevware21/rollup-pre-proc.svg)](https://www.npmjs.com/package/%40nevware21/rollup-pre-proc)
[![downloads](https://img.shields.io/npm/dm/%40nevware21/rollup-pre-proc.svg)](https://www.npmjs.com/package/%40nevware21/rollup-pre-proc)

## Description

This package is a [Rollup](https://rollupjs.org/) plugin that applies [`@nevware21/ts-preproc`](https://github.com/nevware21/ts-build-tools/blob/main/lib/pre-proc/README.md)
preprocessing directives **in memory** during the rollup build — no files on disk are ever modified.

Preprocessing directives (such as `//# ifdef`, `//# if`, `//# else`, `//# endif`) are evaluated against a set of
defined symbols and the code in excluded blocks is either **commented out** (the default, matching ts-preproc's
standard output) or **completely removed** (opt-in, for producing clean bundles without any preprocessing artifacts).
In both cases the **source map is kept accurate** — the plugin uses [MagicString](https://github.com/Rich-Harris/magic-string),
the same library used by rollup itself, to track character positions and generate a correct map.

The plugin integrates at two optional points in the rollup pipeline:

| Hook | Option | Default | Purpose |
|---|---|---|---|
| `transform` | `processFiles` | `true` | Apply the directives to each source module as it is loaded |
| `renderChunk` | `processBundle` | `false` | Remove the remaining preprocessor comments from each output chunk |

The directives are only ever evaluated per module, where each file's directives are complete. The bundle step is a
cleanup pass: by then rollup has removed unused code (and the comments next to it), so it never evaluates directives
or restores commented out code; it only removes the directive lines and the `//#:` commented out lines.

> **Directive syntax** — For the full list of supported directives (`//# ifdef`, `//# ifndef`, `//# if`, `//# elif`,
> `//# else`, `//# endif`, `//# define`, `//# undef`) and their semantics, see the
> [@nevware21/ts-preproc README](https://github.com/nevware21/ts-build-tools/blob/main/lib/pre-proc/README.md).

---

## Installation

```bash
npm install --save-dev @nevware21/rollup-pre-proc
```

`rollup` must be installed separately as a peer dependency (version ≥ 3 and < 5).

The type declarations of the plugin need TypeScript 3.8 or later. Those of rollup itself need
TypeScript 4.2 or later for Rollup 3. Those of Rollup 4 need TypeScript 5.2 or later with the
`esnext.disposable` library, or the `skipLibCheck` option (also with an earlier version).

---

## Quick start

```js
// rollup.config.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";

export default {
  input: "src/index.js",
  output: { file: "dist/bundle.js", format: "cjs", sourcemap: true },
  plugins: [
    rollupPreProc({
      definitions: { PRODUCTION: true }
    })
  ]
};
```

With these definitions, the content of a `//# ifndef PRODUCTION` block (or of a `//# ifdef DEBUG` block, as `DEBUG`
is not defined) is commented out (or removed) before the rest of the rollup pipeline sees it, while the source map
correctly tracks the original lines.
For TypeScript sources see [Using with TypeScript](#using-with-typescript), and for Vite see
[Using with Vite](#using-with-vite). To replace a `ts-preproc` CLI step
see [Moving from the ts-preproc CLI to the plugin](#moving-from-the-ts-preproc-cli-to-the-plugin).

The package has no default export: import `rollupPreProc` by name, as above (also with `require`).

---

## Plugin options (`IRollupPreProcOptions`)

```ts
interface IRollupPreProcOptions {
  // ----- Definitions --------------------------------------------------------

  /** Path to a ts-preproc JSON config file (only read when processFiles is on). */
  configFile?: string;

  /**
   * Working directory used to resolve `configFile`, to locate the git repo
   * root, to resolve the config file's `repoRoot` and to resolve relative
   * `include` / `exclude` patterns (default: process.cwd()). There is no
   * option for the CLI's `-R` repo root: see "Moving from the ts-preproc CLI
   * to the plugin" below.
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
   * A group that is not in the config file is reported as a warning.
   * Requires `configFile`.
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

  /**
   * Remove the remaining directive lines and `//#:` commented out lines from
   * each output chunk via the `renderChunk` hook. Directives are not evaluated.
   * Default: false.
   */
  processBundle?: boolean;

  // ----- File filtering (only applies when processFiles is true) -------------

  /**
   * File patterns to include. Accepts glob strings, RegExp, or arrays.
   * Relative patterns are resolved against `cwd`. They are matched against
   * the module id without its query (such as `?commonjs-proxy`), and on
   * Windows without the `\\?\` prefix of a long path.
   * Default: the .ts, .tsx, .js and .jsx files in any folder.
   */
  include?: string | RegExp | ReadonlyArray<string | RegExp>;

  /**
   * File patterns to exclude. Default: the files in any node_modules folder
   * (a linked package, such as a workspace package, imported by its name is
   * usually matched by its real path); setting this replaces the default.
   * See "File filtering" below.
   */
  exclude?: string | RegExp | ReadonlyArray<string | RegExp>;

  // ----- Output behaviour ---------------------------------------------------

  /**
   * Controls how per-file processing handles the excluded block content.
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

  /**
   * When false, no source maps are generated for the changes, which is faster
   * for large files. A module whose lines are only commented out keeps its
   * mappings, while a module whose code is moved (removed or restored lines,
   * or the processBundle cleanup of a chunk) has none in a build with source
   * maps, and rollup reports a SOURCEMAP_BROKEN warning for it.
   * Default: true. See "Source map support" below.
   */
  sourceMap?: boolean;
}
```

The options that select the definitions and control the output (`configFile`, `cwd`,
`definitionGroups`, `definitions`, `removeExcluded` and `sourceMap`) are also exported as the
`IProcessSourceOptions` type, the options of `processSource` (see [Low-level API](#low-level-api)).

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

`//# ifdef` and `//# ifndef` only check whether a name is defined, not its value: `{ DEBUG: false }` still
defines `DEBUG`. To exclude a `//# ifdef DEBUG` block leave `DEBUG` out of the definitions, or test the value
with `//# if DEBUG` instead.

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
merged on top and take priority. As with the CLI, when several definition groups set the same name,
the first truthy value is used (or the last value, when none of them is truthy). A definition group
that is not in the config file's `definitions` is reported as a rollup warning, and the build
continues without it. Setting `definitionGroups` without a `configFile` is an error. The plugin only
reads the config file (and checks the options that need it) when `processFiles` is on.

The config file must contain a JSON object. It may contain `//` and `/* */` comments (outside
strings, so the `//` of a URL is kept), trailing commas and a byte order mark; the `ts-preproc` CLI
reads it in the same way.

The config file is read at the start of each build, and in watch mode a change to it re-processes the modules it applies to. When it changes
without a new build starting (such as in the Vite dev server), it is read again before the next module
is processed.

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

- As with the CLI, each folder is appended to the root of the git repo that contains `cwd`
  (default: `process.cwd()`), so a leading `/` (or a drive letter) does not make it absolute. That
  root is the closest folder with a `.git`, looking at most 11 folders up. When `cwd` is not inside
  a git repo, the folders are appended to the config file's `repoRoot` (resolved against `cwd`)
  instead, or to `cwd` when the config file has no `repoRoot`. There is no option for the CLI's `-R` repo root (see
  [Moving from the ts-preproc CLI to the plugin](#moving-from-the-ts-preproc-cli-to-the-plugin)).
- The folders are matched as plain paths, not glob patterns (unlike the CLI, which also accepts a
  glob pattern, such as `./lib/*`, for a folder that does not exist). A warning is reported for
  each folder that does not exist when the build starts; the modules of a folder that is created
  during the build (also as a link, or as the target of a link) are still matched.
- A module is matched when its path goes through a group folder, also when the module, one of its
  folders, `cwd` or a group folder is reached through a symbolic link or junction. So a module in a
  folder that is linked into a group folder is matched (the CLI also processes it), but not when it
  is imported by its real path outside the group. A module whose id is not an absolute path (such
  as a virtual module created by another plugin) is not matched.
- The modules are matched by the path that rollup loads them from. When rollup bundles the
  JavaScript that `tsc` wrote to another folder (such as `./build`), the group's source folders
  contain none of the modules, so none is processed: select them with `include` (such as
  `build/**/*.js`) instead. A warning is reported at the end of a build in which no module is in the
  group, or in which none of the modules of the group matches the `include` / `exclude` filters (the
  warning tells which).
- Files must also match the `include` / `exclude` filters.
- Unlike the CLI, the plugin does **not** fall back to the config's `default.group`: when
  `sourceGroup` is not set, every file matching `include` / `exclude` is processed.
- An error is thrown if `sourceGroup` is set without a `configFile`, if the group is not
  defined in the config file or is not an array of folder names, or if the config file's
  `repoRoot` is used and is not a string (when `processFiles` is on, as the config file is not read
  otherwise).
- It only affects per-file processing; the bundle cleanup (`processBundle`) always applies to the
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
//#:(!DEBUG) import { logger } from "./debug-logger";
//# endif

export function greet(name: string) {
  //# ifdef DEBUG
  //#:(!DEBUG) logger.trace("greet called with", name);
  //# endif
  return `Hello, ${name}!`;
}
```

The original code structure is preserved — only the content lines are commented out, and the
label shows which branch excluded the lines (for nested blocks, the outermost excluded one):

- `#ifdef NAME` / `#ifndef NAME`: `(!NAME)`, such as `(!DEBUG)` above.
- `#if expr` / `#elif expr`: the expression in braces, `(!{expr})`, including any `//` comment
  after it.
- `#else`: a `!` in front of the branch before it, so `(!NAME)` or `(!expr)` when that branch was
  included (such as `(!DEBUG)` for the `#else` of an `#ifdef DEBUG` block that is included), or
  `(!!{expr})` when that branch was excluded too.

Any `(` or `)` in a label is written as `[` or `]`. The same label is used when a branch is
excluded because an earlier branch of the chain was included, so `(!{expr})` does not always mean
that `expr` is false. Line numbers stay the same, which makes the generated code easy to inspect.

---

## Remove mode (`removeExcluded: true`)

When `removeExcluded` is `true`, both the excluded content lines **and** all preprocessor
directive lines (`//# ifdef`, `//# else`, `//# endif`, `//# define`, etc.) are deleted from
the output. The result is a clean bundle with no preprocessing artifacts. A directive line that is
reported as an unknown directive because of the text after its keyword (such as `//# endif DEBUG`,
which does not end the block, except the block of a misspelled `#if`, `#ifdef` or `#ifndef`) is removed too.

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

## Moving from the ts-preproc CLI to the plugin

A build that runs the `ts-preproc` CLI before rollup can apply the same directives in rollup
instead, without changing the files on disk:

1. **Run `ts-preproc-restore` first**, with the same arguments as the `ts-preproc` run (the
   `<definitions>` and `<group>`, `-C` and `-R`), as it only restores the files of that group. The
   files on disk then no longer contain lines commented out by an earlier CLI run. Also remove the
   CLI step before the rollup build. The plugin restores those lines in memory, but that is not safe
   when the TypeScript is compiled before the plugin sees it (see
   [Using both ts-preproc and this plugin](#using-both-ts-preproc-and-this-plugin)), and the
   other tools that read the files would still see them commented out.
2. **Map the CLI arguments to the plugin options:**

   | CLI | Plugin option |
   |---|---|
   | `-C <config file>` | `configFile` |
   | `<definitions>`, the first argument (such as `prod,debug`) | `definitionGroups` (both fall back to the config's `default.definition`) |
   | `<group>`, the second argument | `sourceGroup`. The plugin does not fall back to the config's `default.group`: without `sourceGroup` it processes every module that matches `include` / `exclude` |
   | `-D <name>` | `definitions: { <name>: true }` |
   | `-R <repoRoot>` | `cwd`, see below |

3. **`-R` has no plugin option.** The CLI appends the group folders to the `-R` folder. The plugin
   appends them to the root of the git repo that contains `cwd`, and only outside a git repo to
   the config file's `repoRoot` (or to `cwd` itself). When `-R` names the git repo root (such as
   `-R ..` from a package folder), the plugin finds the same folder while the `.git` folder is
   there; to also build without it (such as from a copy of the sources), set `cwd` to the `-R`
   folder, when the config file has no `repoRoot` (or its `repoRoot`, resolved against that `cwd`,
   is the same folder): outside a git repo, the config file's `repoRoot` is used before `cwd`.
   `cwd` is also the folder that `configFile` and relative `include` / `exclude` patterns
   are resolved against. A `-R` folder inside a git repo that is not its root cannot be used.

   When the folders do not match, `sourceGroup` matches no module and the excluded code stays in
   the bundle: each group folder that does not exist is only reported as a warning. To fail the
   build on any rollup warning, use rollup's `--failAfterWarnings` flag; to fail it only on the
   plugin's warnings, throw them from `onwarn`:

   ```js
   export default {
     // ...
     onwarn(warning, warn) {
       // The warnings of the plugin itself (not, for example, the SOURCEMAP_BROKEN warning that
       // rollup reports for it with sourceMap: false)
       if (warning.plugin === "rollup-pre-proc" && warning.code === "PLUGIN_WARNING") {
         throw Object.assign(new Error(), warning);
       }
       warn(warning);
     }
   };
   ```

4. **Check the other plugins when the TypeScript is now compiled by rollup.** If the build used to
   bundle the JavaScript written by `tsc` and now compiles the TypeScript in rollup (such as with
   `rollup-plugin-typescript2`), plugins that select the modules by extension must also accept
   `.ts` files. For example, `rollup-plugin-cleanup` only processes `.js`, `.jsx` and `.mjs` files
   by default, so the comments of the TypeScript modules stay in the bundle unless you add
   `extensions: ["js", "jsx", "mjs", "ts", "tsx"]`.
5. **Compile the TypeScript with `rollup-plugin-typescript2`, listed after this plugin.** It
   compiles the code that the plugin processed, as TypeScript compiled the files that the CLI
   processed, so the directives can stay where they are, and TypeScript type-checks the code without
   the excluded blocks (see [Using with TypeScript](#using-with-typescript)). With
   `@rollup/plugin-typescript`, check the places of the directives: the CLI applied them before
   TypeScript compiled the file, while the plugin only finds the ones that are still in the
   JavaScript that TypeScript writes. It drops or moves them in some places, such as after the last
   member of a class or (with an ES5 target) in an `async` function, see
   [With @rollup/plugin-typescript](#with-rollupplugin-typescript).
6. **Expect the module order to differ** with `@rollup/plugin-typescript` (not with
   `rollup-plugin-typescript2` listed after this plugin, which compiles the code without the excluded
   blocks, as TypeScript did after the CLI). TypeScript decides
   which imports to drop (the ones that are not used as values) from the whole file, before this
   plugin applies the directives. So an import that is only used inside an excluded block is kept,
   while the CLI hid that code from TypeScript, which dropped the import. Rollup then still loads
   that module, which can change the order of the modules in the bundle and keep any side effects
   it has. Put such an import inside the same `#ifdef` block as the code that uses it. For the same
   reason, the temporary variables that TypeScript adds (such as `_a` and `_b`) can be named
   differently, as TypeScript now also compiles the code of the excluded blocks.
7. **Keep the CLI for builds outside rollup.** The plugin only processes the modules of a rollup
   build. A `tsc` build of the declaration files, or the build or run of the tests, still sees
   every block, so keep the CLI step for those (and `ts-preproc-restore` after them), or make sure
   that the code compiles with every block included.

---

## Using both `ts-preproc` and this plugin

It is valid and intentional to use the `ts-preproc` CLI and this plugin in the same project.
The CLI is typically used to pre-process TypeScript source files before compilation (e.g. to
hide debug imports from the TypeScript compiler), while the plugin is used to resolve any
remaining directives during the rollup bundle step.

The plugin handles already-processed input gracefully. At the start of every file
pass, `undefSrc()` is called automatically to strip any `//#:` comment-out markers left by
a previous ts-preproc run, restoring the original clean source before the plugin's own
definitions are applied.

> **TypeScript sources:** restoring commented out code is only safe when the plugin receives
> the source text itself, as it does with `rollup-plugin-typescript2` listed after it (see
> [Using with TypeScript](#using-with-typescript)). With `@rollup/plugin-typescript` (or
> `rollup-plugin-typescript2` listed first) the plugin receives the compiled JavaScript, where a
> line the CLI commented out is still uncompiled TypeScript, and TypeScript has already dropped any
> import that was only used by that code. Restoring it can break the build, or fail at runtime with
> no build error. In that setup, use the **same definitions** in both tools (the plugin then
> has nothing to restore), or run `ts-preproc-restore` before bundling.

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
single-pass run; if different definitions are used the plugin's definitions win (subject to
the TypeScript note above).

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
(different) definitions. When the plugin receives the source text (JavaScript sources, or
TypeScript compiled by a plugin listed after it that compiles the code it receives, such as
`rollup-plugin-typescript2`), you can use ts-preproc for
development-time source management with one set of definitions and the plugin with a
different set for the final bundle. When the TypeScript is compiled before the plugin sees it,
code that ts-preproc commented out cannot be restored safely: use the same definitions instead.

### Source map consideration when mixing both tools

When ts-preproc has modified files on disk (adding `//#:` markers), the plugin removes the
markers as edits to the file content it received, so its source map still maps every
character back to its position in the on-disk file.

### What not to do

- **Do not remove excluded code from the source files on disk** — this is why the
  ts-preproc CLI has no removal option: it only comments out excluded blocks, preserving
  the original structure so it can be restored at any time.
- **Do not mix file-based removal (external tooling) with the plugin** — if some external
  tool has permanently deleted lines from source files, the plugin cannot restore them and
  will process whatever remains. Ensure the plugin always receives either the original clean
  source or the ts-preproc comment-out format.

---

## Errors and warnings

The problems found while applying the directives to a module are reported through rollup, with
the module and line:

- An `#if` or `#elif` expression that is not valid JavaScript, or that is missing (such as a bare
  `//#if`, or `//#if;`), fails the build, also inside an excluded block, for an `#elif` that is not evaluated
  because an earlier branch was included (or because it belongs to the chain of a misspelled `#if`, `#ifdef` or
  `#ifndef`), and for an `#elif` without a matching `#if`. This includes a comment such as `// # if you need this`, which
  is an `#if` directive. An expression that assigns to or deletes a name, or changes `this`, when it
  is evaluated (such as `#if DEBUG = 1`) also fails the build: use `==` or `===` to compare (only the
  names are checked, not the properties of their values). An `#if` is evaluated also inside an
  excluded block, and an `#elif` only when no earlier branch was included (and never in the chain of a
  misspelled `#if`, `#ifdef` or `#ifndef`).
- The following are reported as rollup warnings, and the build continues:
  - an unknown directive, such as `//# endfi` (other `//#` comments followed by a word, except `#region`,
    `#endregion`, `# sourceMappingURL=`, `# sourceURL=`, `# debugId=`, `# allFunctionsCalledOnLoad` and
    annotations such as `#__PURE__`, are reported as likely misspelled directives), or an `#else` or `#endif` followed by text other
    than a `//` comment (such as `//# endif DEBUG` or `//# endifDEBUG`), which does not end the block (except
    that an `#endif` followed by other text ends the block of a misspelled `#if`, `#ifdef` or `#ifndef`)
  - a misspelled `#if`, `#ifdef` or `#ifndef` (such as `//# ifdef!DEBUG`, `//# ifdefDEBUG` or `//# if$X`), which
    still starts a block, so its `#endif` does not end the enclosing block; as its condition is not known, the
    lines of the block and of its `#elif` and `#else` branches are included or excluded with the enclosing block (an
    `#if` directly followed by an ASCII letter, a digit or `_`, such as `//# ifDEBUG`, is not a directive, but one
    of the other `//#` comments above)
  - each line of the `//#<Directive>:<Comment>` form of `@nevware21/ts-preproc` 0.1.5 (such as
    `//#ifdef:debug only` ... `//#endif:debug only`), which is otherwise ignored, as in 0.1.5 (an `#ifdef:` line
    does not start a block), except that an `#endif:` line now ends the block of a misspelled `#if`, `#ifdef` or
    `#ifndef`; a comment after the name, as its grammar also allowed (such as `//# ifdef DEBUG:why`), is part of
    the name, as in 0.1.5, and such a name is now reported as an invalid name (see below)
  - an `#endif`, `#else` or `#elif` without a matching `#if`, `#ifdef` or `#ifndef`
  - a second `#else`, or an `#elif` after the `#else`, of the same block
  - an `#if`, `#ifdef` or `#ifndef` block (or its `#elif` or `#else` branch) that is not closed by
    an `#endif` in the same module
  - an `#ifdef`, `#ifndef` or `#undef` without a name (such as a bare `//#ifdef`, or `//#ifdef// TODO`,
    which still open a block), or with a name that contains spaces, parentheses other than
    around it (such as `//#ifdef (A)(B)`) or a `:` (such as `//#ifdef DEBUG:why`, which checks the name
    `DEBUG:why`), and a `#define` without a name (such as a bare `//#define`, or `//#define // comment`)
    or with a name that contains parentheses (such as `//#define NAME(arg)`), which defines nothing, or a
    `:` (such as `//#define DEBUG:why`, which defines `DEBUG:why`)
  - a `sourceGroup` folder that does not exist
  - a `sourceGroup` that contains none of the modules of the build, or whose modules do not match the
    `include` / `exclude` patterns (at the end of the build; not in the Vite dev server, which loads
    the modules when they are requested)
  - a definition group that is not in the config file's `definitions`

With `processFiles: false`, the config file is not read, so a missing or invalid config file is not
reported, nor is a `sourceGroup` or `definitionGroups` option without a `configFile`.

To fail the build on these warnings, see the `onwarn` example in
[Moving from the ts-preproc CLI to the plugin](#moving-from-the-ts-preproc-cli-to-the-plugin).

In watch mode, rollup only transforms the modules that changed (or whose config file changed) again,
so a rebuild does not report the warnings of the other modules again. Rollup also restores the
modules from its cache when a build passes the `cache` of an earlier build: the plugin keeps a hash of
the definitions (with `removeExcluded` and `sourceMap`) that it applied in the meta-data of each module,
so a module is transformed again when they differ, or when only one of the two builds processes it (such
as after a change to `include`).

- Each `rollupPreProc` plugin of a build keeps its own, by its position among them, so the modules
  that a plugin processes are also transformed again when a plugin is added in front of it or removed.
- A build without any `rollupPreProc` plugin cannot tell that the modules in the cache were processed, so
  do not pass it the `cache` of a build that has one.
- The plugin answers before the other plugins whether a cached module is transformed again, as rollup
  only asks the plugins until one gives an answer other than `null` (such as
  `@rollup/plugin-commonjs`, which answers that the cached module can be used).
- A module is transformed again in every build when a definition has a value that cannot be compared
  with that of the earlier build: a function, a symbol, a value that refers to itself, an object with
  symbol keys, or an object other than an array, a plain object, a `RegExp`, a `Date`, a `Map` or a `Set`.
- Only the definitions are compared, not the globals that an expression uses: after a change to
  `process.env.MODE`, a module with `//# if process.env.MODE === "prod"` is not transformed again. Pass such
  a value as a definition instead (such as `definitions: { MODE: process.env.MODE }`). Also do not use a
  `cache` that you saved to disk after you update this package.

The expressions are run as code by the build, with the same access as your rollup config (such as to
`process`), so only process sources that you trust. The files in `node_modules` are not processed by
default.

An expression that throws when it is evaluated (such as `DEBUG.level > 1` when `DEBUG` is not
defined) evaluates as `false` and is not reported.

As with other rollup plugins, the line is the line of the code that this plugin receives, which is
also the code shown in rollup's code frame. When an earlier plugin has changed the code (such as
`@rollup/plugin-typescript`, which compiles TypeScript when the module is loaded), it can differ from
the line in the source file.

---

## Source map support

The plugin uses [MagicString](https://github.com/Rich-Harris/magic-string) internally to track the
exact character positions of every change, and returns a source map for each module whose code it
moves. As the code of each line is moved as a whole, the map has a mapping for each word and each
other character (MagicString's `hires: "boundary"`), which keeps it accurate for every identifier
while being much smaller than a map with a mapping for each character.

When the plugin only comments out lines, the code of the other lines is not moved, so with Rollup 4.55
or later it returns a `null` map, which tells rollup that the positions did not change: the source maps
of the build are as accurate, and take less time and memory. It still returns a map for a module in which
the code of a commented out line may be used (such as after the end of a block comment or template
literal), for a `.jsx` or `.tsx` module, and in the Vite dev server.

The returned map includes `sourcesContent` so that tools that consume the map
(debuggers, coverage reporters) can show the original source inline.

Rollup composes this map with maps from other plugins automatically, so no additional
configuration is needed — just ensure `sourcemap: true` is set in your rollup output options.
The `processBundle` cleanup only generates a map for an output that has `sourcemap` set.

Set `sourceMap: false` to generate no maps, which is faster for very large files (`processSource`
then returns a `null` map):

- When the plugin only comments out lines, it returns a `null` map (with any version of rollup), so the
  source maps stay correct.
- When it moves code, that is when it removes lines (`removeExcluded: true`), restores lines
  commented out with `//#:`, or removes the preprocessor comments of a chunk (`processBundle`), it
  leaves the map out of its result. Rollup then has no mappings for that module (or, for the
  `processBundle` cleanup, for the whole chunk), and reports a `SOURCEMAP_BROKEN` warning for the
  plugin in a build with source maps, or when a later plugin asks for the combined source map.
  Other tools that run rollup plugins, such as the Vite dev server, may not report it.

---

## Processing individual files vs. the bundle

### Per-file processing (`processFiles: true`, the default)

Each source module is preprocessed as it enters rollup's module graph. This is where the
directives are applied: each file's directives are complete and balanced, and each file's
source map is resolved independently against the original file path. A `//# define` or
`//# undef` only applies to the rest of the file that contains it.

```js
rollupPreProc({
  definitions: { PRODUCTION: true },
  processFiles: true  // default
})
```

### Bundle cleanup (`processBundle: true`)

After rollup has assembled each output chunk, the cleanup pass removes the preprocessor
comments that are left in it: the directive lines (`//# ifdef`, `//# endif`, etc., also one that
is an unknown directive because of the text after its keyword, such as `//# endif DEBUG`) and the
lines commented out with `//#:` (by the per-file pass in comment-out mode, or by the
`ts-preproc` CLI). Use it to keep the per-file comment-out output while still shipping a
bundle without preprocessing artifacts:

```js
rollupPreProc({
  definitions: { PRODUCTION: true },
  processBundle: true    // comment out per file, then remove the comments from the bundle
})
```

The cleanup pass does **not** evaluate directives. By the time a chunk is rendered, rollup has
removed unused code together with the comments around it, so the directives in a chunk are often
incomplete and evaluating them again could bring back excluded code. This means code from
modules that were not processed per file (outside `include` / `exclude` or the `sourceGroup`)
keeps all of its branches; only the comments are removed. `definitions` and `removeExcluded`
have no effect on the cleanup pass.

The cleanup is a plain text pass over each line of the chunk: a line inside a multi-line
string or template literal that looks like a directive or a `//#:` line is removed too,
including in code from dependencies. With `output.compact`, rollup joins the code of the modules
without line breaks, so the first line of a module can follow the code of the module before it on
the same line: the cleanup also removes that first line (up to its line break) when it is a
preprocessor comment. It finds the modules in the chunk by the code that rollup wrote for them, so list
this plugin before the plugins that change the chunk (in their `renderChunk` hook), such as a minifier:
it otherwise keeps that first line of a module that they changed.

List the plugin in `plugins` also when it is only used for this cleanup. In the `output.plugins` of an
output the cleanup works too, but rollup then reports a warning for each hook of the plugin that only
runs while the modules are loaded.

---

## File filtering

By default the plugin transforms `.ts`, `.tsx`, `.js`, and `.jsx` files outside `node_modules`. Use
`include` and `exclude` to refine which files are processed (these only affect the `transform` hook;
the bundle cleanup always applies to the whole chunk). Setting `exclude` replaces the default
`["**/node_modules/**"]`. The patterns are matched against the module id without its query, so
`file.ts?commonjs-proxy` is matched as `file.ts`, and on Windows without the `\\?\` prefix of a long
path (so `\\?\C:\src\a.ts` is matched as `C:\src\a.ts`). A module whose id contains `\0` (by
convention a virtual module of another plugin, such as the helpers of `@rollup/plugin-commonjs`) is
never processed, whatever the patterns. A part of a file that another plugin loads as a module of its
own, such as the `Comp.vue?vue&type=script&lang.ts` of a Vue component, is matched as that file
(`Comp.vue`), so add it to `include` (such as `["**/*.ts", "**/*.js", "**/*.vue"]`, which replaces the
default). The directives of a module that is not processed stay in the
output as they are (`processBundle: true` removes the directive lines, but keeps the code of every
branch, as it evaluates nothing).

A package that is linked into `node_modules` (such as a workspace package of npm, yarn, pnpm or
rush) and imported by its name is usually not excluded by default: the resolver that finds it (such
as `@rollup/plugin-node-resolve`) resolves the link, unless `preserveSymlinks` is set, so the module
id is the real path of the package, which is not in a `node_modules` folder. (`@rollup/plugin-node-resolve`
also resolves a relative path through a linked folder, such as `./node_modules/pkg/index.js`, to the
real path; without such a resolver plugin, rollup itself only resolves a link to the file itself, so
that module keeps its path through the linked folder and is excluded.) The plugin then processes the
package's files too, restoring the lines that the package's own build commented out
(`//#:`) before applying the definitions of this build. To only process the project's own files,
set `include` (such as `src/**`) or use `sourceGroup`; and build a library with
`removeExcluded: true` or `processBundle: true`, so that its output has no lines to restore.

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
which supports glob strings and `RegExp` instances. Relative patterns (such as `src/**/*.ts`) are
resolved against the `cwd` option (default: `process.cwd()`); patterns that start with `**` match
anywhere. The patterns are matched against the module id as text, so the case must match (also for
the drive letter on Windows) and symbolic links are not resolved. (The `sourceGroup` folders, by
contrast, are matched through symbolic links, and on Windows ignoring the case.)

To reuse the folders defined for a source group in a `ts-preproc` config file, use the
`sourceGroup` option instead (see [Limiting processing to a source group](#limiting-processing-to-a-source-group)).

---

## Complete examples

### Using with TypeScript

List [`rollup-plugin-typescript2`](https://github.com/ezolenko/rollup-plugin-typescript2) after this
plugin. It compiles the code that it receives from the plugins before it (in its `transform` hook), so
this plugin processes the TypeScript source, as the `ts-preproc` CLI does, and TypeScript compiles and
type-checks each module without its excluded blocks:

```js
// rollup.config.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";
import typescript from "rollup-plugin-typescript2";

export default {
  input: "src/index.ts",
  output: { file: "dist/bundle.js", format: "esm", sourcemap: true },
  plugins: [
    rollupPreProc({
      definitions: { PRODUCTION: true }
    }),
    typescript()
  ]
};
```

- Code that an excluded block breaks fails the build, such as a call to a function that is declared in
  the block (`TS2304: Cannot find name`), with the `check` and `abortOnError` options of
  `rollup-plugin-typescript2` on, as they are by default. In comment-out mode (the default) the lines
  keep their numbers, so a type error has the line of the source file; with `removeExcluded: true` it
  has the line of the code without the excluded lines. To ship a bundle without the excluded code and
  keep the lines, comment out per file and clean the bundle (see
  [Comment out per file, clean the bundle](#comment-out-per-file-clean-the-bundle)).
- TypeScript drops an import that is only used in an excluded block, as with the CLI, so rollup does
  not load that module.
- Code that the `ts-preproc` CLI commented out can be restored with other definitions (see
  [Using both ts-preproc and this plugin](#using-both-ts-preproc-and-this-plugin)).
- The directives can be anywhere: the limits of `@rollup/plugin-typescript` (below) do not apply.
- Rollup combines the source maps of the two plugins, so the bundle maps back to the TypeScript source.

A module is type-checked against the other modules as `rollup-plugin-typescript2` has them at that
point: a module that it has not compiled yet (such as one that the module imports) is read from disk,
with all of its blocks. So an import of a function that another module declares in an excluded block is
not reported by TypeScript, but rollup still fails the build, as that module does not export it
(`"helper" is not exported by ...`).

When `rollup-plugin-typescript2` is listed first, it compiles and type-checks the original source, and
this plugin processes the JavaScript that it writes, as with `@rollup/plugin-typescript`.

Plugins that only remove the types (such as those for esbuild, SWC, Sucrase or Babel) also compile the
code that they receive, so this plugin processes the TypeScript source when it is listed before them,
but they do not type-check it.

#### With @rollup/plugin-typescript

`@rollup/plugin-typescript` compiles and type-checks the TypeScript files on disk when rollup loads
them (in its `load` hook, which rollup runs before the `transform` hook of this plugin). So this plugin
processes the compiled JavaScript, whatever the order of the plugins, and TypeScript does not report
the code that an excluded block breaks, such as a call to a function that is declared in the block:
the build passes, and the code fails when it runs. TypeScript also keeps an import that is only used in
an excluded block (see step 6 of
[Moving from the ts-preproc CLI to the plugin](#moving-from-the-ts-preproc-cli-to-the-plugin)), and
code that the `ts-preproc` CLI commented out cannot be restored safely (see
[Using both ts-preproc and this plugin](#using-both-ts-preproc-and-this-plugin)).

The directives must still be in the JavaScript that TypeScript writes:

- Do not set `removeComments: true` in the TypeScript config used for the bundle.
- Make sure that each directive is followed by code that remains in the JavaScript output.
  TypeScript drops the comments in front of the code that it removes: an import that is only used
  as a type, `import type` and `export type`, an interface, a type alias, a `declare` statement, a
  namespace that only contains types, a `const enum` (unless `preserveConstEnums` is set), the overload
  signatures of a function, an `abstract` member or index signature of a class, and a class field
  without a value (below the ES2022 target, or with `useDefineForClassFields: false`).
  A directive in front of them is lost with them:
  - A lost `//# ifdef` (or `//# if`) leaves its `//# endif` without a block, which is reported as a
    warning, and the code of the block is kept.
  - A lost `//# endif` (or `//# else` or `//# elif`) is reported as a block that is not closed, but
    the block then goes on to the end of the module: when it is excluded, the rest of the module is
    commented out (or removed) and the build still passes, so the code fails when it runs (such as
    with a `ReferenceError` for a function that was commented out).

  Move the type-only code away from the directives, and fail the build on the plugin's warnings
  (see the `onwarn` example in [Moving from the ts-preproc CLI to the plugin](#moving-from-the-ts-preproc-cli-to-the-plugin)).
- In a class, put a member of the same kind directly after the `//# endif` of a block: a method after
  a block of methods, and a field with a value after a block of such fields (a static one after static
  ones). TypeScript drops the comments after the last member of a class, with every target, and it moves
  other members to another place, with the directives in front of them: the fields with a value (below
  the ES2022 target, or with `useDefineForClassFields: false`) into the constructor and, with an ES5
  target, the constructor and the `get` and `set` accessors. So also keep the constructor itself out of
  the blocks (a block inside it works) and, with an ES5 target, the accessors. Otherwise the build fails
  with a syntax error, or the wrong members are left out, **which is not always reported**.
- In an object literal that TypeScript rewrites into a call or an expression, put a property with an
  ordinary (not computed) name directly after the `//# endif` of a block, or use a later target. This
  is one with a computed property name (such as `{ a: 1, [KEY]: 2, b: 3 }`) with an ES5 target, and one
  with a spread (such as `{ a: 1, ...base }`) with a target below ES2018. The `//# endif` of a block
  that ends with the last property, or in front of the spread or the first computed property, is
  otherwise lost or written inside the rewritten code, which fails the build with a syntax error. Also
  keep the spread itself out of the blocks, as it is otherwise kept when its block is excluded.
- With an ES5 target, TypeScript rewrites an `async` function or a generator into a state machine: it
  splits the code into `case` clauses at each `await` and `yield`, and copies a directive in front of
  such a statement into the next clause. Do not use a directive block in such a function, unless the
  block contains no `await` or `yield` and is followed by a statement that contains none either.
  Otherwise the build fails with a syntax error or, when the block is followed by a statement such as
  `return await load();`, the code after the block is left out with it **without a warning**, so `load`
  is never called:

  ```ts
  async function run() {
    //# ifdef DEBUG
    log("run");
    //# endif
    return await load();    // ES5 target: not called when DEBUG is not defined
  }
  ```

  Move the code of the block into a function that is not `async` (with the block inside it), or use an
  ES2015 or later target.
- In an `enum`, give the member after a block a value (such as `C = 1`). TypeScript otherwise numbers it
  before this plugin leaves out the members of the block, so the excluded members are counted.

The `ts-preproc` CLI and `rollup-plugin-typescript2` (listed after this plugin) do not have these limits
(from the code that has to follow a directive), as the excluded code is commented out (or removed)
before TypeScript compiles the file.

#### With TypeScript 7.0

TypeScript 7.0 does not have the JavaScript API that `rollup-plugin-typescript2` and
`@rollup/plugin-typescript` use. To build with it, compile with `tsc` first and bundle the JavaScript
that it writes, with the limits listed for
[@rollup/plugin-typescript](#with-rollupplugin-typescript): select those modules with `include` (such
as `build/**/*.js`) rather than a `sourceGroup`, whose folders are those of the TypeScript sources (see
[Limiting processing to a source group](#limiting-processing-to-a-source-group)).

### Using with Vite

Add the plugin to the `plugins` of the Vite config, for both the build and the dev server (tested with
Vite 5, 7 and 8):

```js
// vite.config.js
import { defineConfig } from "vite";
import { rollupPreProc } from "@nevware21/rollup-pre-proc";

export default defineConfig(({ mode }) => ({
  plugins: [
    rollupPreProc({
      definitions: mode === "production" ? { PRODUCTION: true } : { DEBUG: true },
      removeExcluded: true
    })
  ]
}));
```

Vite compiles TypeScript without keeping all of the comments, so the plugin runs before the plugins of
Vite (it sets `enforce: "pre"`, which rollup ignores), wherever it is in the list. It therefore processes the
TypeScript sources, and does not have the limits listed for [@rollup/plugin-typescript](#with-rollupplugin-typescript).
When another plugin in your config must run before it (such as one that writes directives), list that plugin
first and give it `enforce: "pre"` too.

Use `removeExcluded: true` for directives between the tags of JSX, where a `//` line is not a comment but
text of the page.

### Production build — remove all debug code

```js
// rollup.config.prod.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";
import typescript from "rollup-plugin-typescript2";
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
import typescript from "rollup-plugin-typescript2";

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
      // removeExcluded: false  ← default; production-only (`//# ifdef PRODUCTION`) blocks are commented out
    }),
    typescript()
  ]
};
```

### Using a shared config file

```js
// rollup.config.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";
import typescript from "rollup-plugin-typescript2";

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

### Comment out per file, clean the bundle

Comment-out mode keeps every module's line numbers unchanged while the directives are applied;
the bundle cleanup then removes the leftover preprocessor comments from the final output:

```js
// rollup.config.js
import { rollupPreProc } from "@nevware21/rollup-pre-proc";
import typescript from "rollup-plugin-typescript2";

export default {
  input: "src/index.ts",
  output: { file: "dist/bundle.js", format: "esm", sourcemap: true },
  plugins: [
    rollupPreProc({
      definitions: { PRODUCTION: true },
      processBundle: true
    }),
    typescript()
  ]
};
```

---

## Low-level API

The plugin also exports the underlying processing functions for use in custom tooling:

```ts
import { processSource, buildContext, IProcessSourceOptions } from "@nevware21/rollup-pre-proc";

const options: IProcessSourceOptions = { definitions: { DEBUG: true } };

// Build the definitions (from the config file, if any, and `definitions`)
const ctx = buildContext(options);   // { defs: { DEBUG: true } }

// Process a source string directly
const result = processSource(myCode, options, "my-file.ts");
if (result) {
  console.log(result.code);  // transformed code
  console.log(result.map);   // MagicString source map (null with sourceMap: false)
}
```

`processSource` takes the `IProcessSourceOptions`: `configFile`, `cwd`, `definitionGroups`,
`definitions`, `removeExcluded` and `sourceMap`. The plugin options can be passed too, but the
ones that select the modules (such as `include` or `sourceGroup`) are not used. It reads the config
file (if any) on each call, returns `null` when the code needs no changes, writes the warnings
(including a definition group that is not in the config file) to `console.error`, and throws an
`Error` (with a `line` property) for an invalid `#if` / `#elif` expression, and an `Error` for
`definitionGroups` without a `configFile`.

`buildContext` returns the `{ defs }` context that `convertFile` of `@nevware21/ts-preproc`
takes, so you can also apply the directives with the ts-preproc API.

---

## Relationship to `@nevware21/ts-preproc`

| | `@nevware21/ts-preproc` | `@nevware21/rollup-pre-proc` |
|---|---|---|
| **Operation** | Modifies `.ts` files on disk | Processes source strings in memory |
| **Integration** | CLI / npm script | Rollup plugin |
| **Source maps** | N/A (source files are modified) | Maintained via MagicString |
| **Config format** | Same JSON config file | Same JSON config file |
| **Directive syntax** | `//# ifdef` etc. | Same |
| **Comment-out output** | `//#:(!NAME) ...` prefix | Same |
| **Remove mode** | Not supported — destructive on source files | `removeExcluded: true` (in-memory only) |
| **Restore** | `ts-preproc-restore` CLI | `undefSrc()` (automatic for each file) |

Both packages share the same directive syntax and config file format, so you can use
`ts-preproc` to pre-process source files during development and `rollup-pre-proc` to
apply the same logic during bundling without any configuration duplication.

---

## License

MIT — see [LICENSE](https://github.com/nevware21/ts-build-tools/blob/main/LICENSE)
