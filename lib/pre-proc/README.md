<h1 align="center">@nevware21/ts-preproc</h1>
<h2 align="center">A simple pre-processor for TypeScript files using syntax similar to the C preprocessor</h2>

![GitHub Workflow Status (main)](https://img.shields.io/github/actions/workflow/status/nevware21/ts-build-tools/ci.yml?branch=main)
[![npm version](https://badge.fury.io/js/%40nevware21%2Fts-preproc.svg)](https://badge.fury.io/js/%40nevware21%2Fts-preproc)
[![downloads](https://img.shields.io/npm/dt/%40nevware21/ts-preproc.svg)](https://www.npmjs.com/package/%40nevware21/ts-preproc)
[![downloads](https://img.shields.io/npm/dm/%40nevware21/ts-preproc.svg)](https://www.npmjs.com/package/%40nevware21/ts-preproc)

## Description

This package provides a simple pre-processor which can be run against your TypeScript files using single line comments
to comment out the code which does not "pass" the pre-processor directives. The comments include additional details about
why the line(s) were commented out and these comments are also used to identify and revert your source files back to the
original form.

It also has a configuration file which can be used to switch the definition state to enable building multiple variants from
a single common source file, or to enable exposing debug hooks only during a debug build.

## Directives

Directives may be nested, so multiple states may be evaluated to true or false and cause the different
flow of control to be used.

Each directive conforms to the following regex `^(\s*)\/\/\s?#\s*((?:(?:ifdef|ifndef|if|elif|else|endif|define|undef)\b|(?:ifn?def|endif)\w).*)$`
(the second alternative matches a misspelled `#ifdef`, `#ifndef` or `#endif` directly followed by a word, such as
`//#ifdefDEBUG`, as described below),
where all directives must be preceded by only whitespace and are included in standard single line comment, there may be
at most one whitespace character (such as a space) between the `//` and the `#`, and any whitespace between the `#` and
the directive.

```ebnf
Directive = "#" ("if" | "ifdef" | "ifndef" | "else" | "elif" | "endif" | "define" | "undef") DirectiveBody;

DirectiveBody = { Any };

Any = ? any character except newline ?;
```
```ts
//#<Directive>
// #<Directive>
//# <Directive>
```

The name or expression of a directive follows it after any whitespace (such as a space or a tab), or in
parentheses (such as `//#ifdef(DEBUG)`). An `#if` / `#elif` expression may also follow it directly when it
starts with a character that cannot be part of a name, that is other than an ASCII letter, a digit, `_`, `$` or
a character outside ASCII, and other than `:` (such as `//#if!DEBUG`, which is `//#if !DEBUG`; `//#if$X` and
`//#if:why DEBUG` are reported as unknown directives, as described below). The
`#define`, `#ifdef`, `#ifndef` and `#undef` name and the `#if` / `#elif` expression may be followed by a `//`
comment, and a `//` comment directly after the keyword ends it too (so `//#ifdef// TODO` is an `#ifdef` without
a name). The `#else` and `#endif` directives may only be followed by a
`//` comment (such as `//#endif // DEBUG`): a line with other text after them (such as `//#endif DEBUG`) is
reported as an unknown directive and does not end the block (except that an `#endif` followed by other text ends
the block of a misspelled `#if`, `#ifdef` or `#ifndef`, as described below).

A misspelled `#if`, `#ifdef` or `#ifndef` (such as `//#ifdef!DEBUG`, `//#ifdefDEBUG`, `//#ifndef-X` or `//#if$X`,
but not the `//#ifdef:<comment>` form described below) is also reported as an unknown directive, and still starts a
block, so its `#endif` does not end the enclosing block. As its condition is not known, its lines (also those of its
`#elif` and `#else` branches) are included or excluded with the enclosing block, as if the misspelled directive and
its `#elif`, `#else` and `#endif` lines were not there; the expression of its `#elif` is still checked, but not
evaluated, and a second `#else`, or an `#elif` after its `#else`, is still reported. Its block is ended by an
`#endif`, or by an `#endif` followed by other text (such as `//#endif DEBUG` or `//#endifDEBUG`, which are still
reported). As any word directly after `#ifdef` or `#ifndef` makes it a misspelled directive, a comment such as
`//#ifdefs are below` also starts a block, so the `#elif`, `#else` and `#endif` that follow it belong to that block,
rather than to the enclosing one. An `#if` directly followed by an ASCII letter, a digit or `_` (other than `#ifdef`
and `#ifndef`, such as `//#ifDEBUG` or `//#iffy`) is not a directive at all, but one of the other comments described
below.

The `//#<Directive>:<Comment>` form of version 0.1.5 (such as `//#ifdef:debug only` ... `//#endif:debug only`),
which its README documented but which was never implemented, is reported as an unknown directive on each of its
lines and otherwise ignored, as in 0.1.5: an `#if:`, `#ifdef:` or `#ifndef:` line does not start a block, and an
`#elif:`, `#else:` or `#endif:` line does not change the block (except that an `#endif:` line ends the block of a
misspelled `#if`, `#ifdef` or `#ifndef`, as described above). Its grammar also allowed the comment after the name
or expression (such as `//#ifdef DEBUG:why`), where the `:` and the comment are part of the name or expression, as
in 0.1.5. A name with a `:` is now reported as an invalid name, and still used (so `//#ifdef DEBUG:why` checks
the name `DEBUG:why`, and its block is excluded even when `DEBUG` is defined, and `//#define DEBUG:why` defines
`DEBUG:why`), and an `#if` or `#elif` expression such as `DEBUG:why` is not valid JavaScript, so it is an error.

Other comments that start with `//#` or `// #` followed by a word are not directives (except for a word that starts
with `ifdef`, `ifndef` or `endif`, such as `//#ifdefDEBUG` or `//#endifDEBUG`, which is a misspelled directive) and
are processed like any other line; except for `#region`, `#endregion`, `# sourceMappingURL=`, `# sourceURL=`, `# debugId=`,
`# allFunctionsCalledOnLoad` and annotations such as `#__PURE__`, they are reported as `Unknown/Unsupported directive [...]` because they are most
likely a misspelled directive (such as `//#endfi`).

### #if

Evaluates the expression, which may be any JavaScript expression: the block is included when its value is
truthy (such as `true`, a number other than `0` or a string that is not empty). The expression may include any of the defined names; a name that is not defined evaluates as `undefined`
(so `//#if !DEBUG` is included when `DEBUG` is not defined), unless it is a global (such as `Math`, `process`
or `fetch`), which evaluates as the global. `this` only contains the defined names, so `"DEBUG" in this` checks
whether `DEBUG` is defined. The expression may end with a `;` (also before a `//` comment, and
before, between or after `/* */` comments), but a `;` followed by more code (such as `DEBUG; TEST`)
is an error. An expression may not assign to or delete a name (a definition or a global), or change `this`
(such as `this.DEBUG = 1` or `Object.freeze(this)`): one that does when it is evaluated (such as
`//#if DEBUG = 1`, a typo for `DEBUG == 1`) is an error, and the change is not made. Only the names are
checked, not the properties of their values, so a change such as `CONFIG.level = 1` (or `globalThis.x = 1`)
is not detected (and changes that value).

An expression that is not valid JavaScript, or that is missing (such as a bare `//#if`, or one that is only
`;` or a comment, such as `//#if;` or `//#if // TODO`), is an error (see [Errors and warnings](#errors-and-warnings)), while an expression that throws
when it is evaluated (such as `DEBUG.level > 1` when `DEBUG` is not defined) evaluates as `false`.

The expressions are run as code with the permissions of the process (they can use `process`, for example), so
only process sources that you trust. This includes the `.ts` files of packages when a source group folder
contains a `node_modules` folder.

Each directive must be ended with the `//#endif` otherwise the state will apply to the end of the
current file (which is reported).

```ts
//#if Expression
...
//#endif

//#if(Expression)
...
//#endif
```

### #ifdef

Evaluates whether the defined name exists, this does not evaluate the value of the definition only
whether it has been defined. Even if the value is an empty string this will still evaluate to true.

An `#ifdef` or `#ifndef` without a name (such as a bare `//#ifdef`, or `//#ifdef // TODO`) is reported, and
still opens a block for an empty name, which is never defined: so an `#ifdef` block without a name is
excluded, and an `#ifndef` block is included.

Each directive must be ended with the `//#endif` otherwise the state will apply to the end of the
current file (which is reported).

```ts
//#ifdef VALUE
...
//#endif

//#ifdef(VALUE)
...
//#endif
```

### #ifndef

Evaluates whether the defined name does not exist, the value is not used only the presence or absence
of the defined name.

Each directive must be ended with the `//#endif` otherwise the state will apply to the end of the
current file (which is reported).

```ts
//#ifndef VALUE
...
//#endif

//#ifndef(VALUE)
...
//#endif
```

### #else

This directive may be used during the evaluation of `#ifdef`, `#ifndef` or `#if` and will apply to the
most recent instance, it is only included when none of the previous `#if`, `#ifdef`, `#ifndef` or `#elif`
branches were included (except in the chain of a misspelled `#if`, `#ifdef` or `#ifndef`, whose branches are
included or excluded with the enclosing block, as described in [Directives](#directives)). If placed after an
`#endif` then it will apply to the previous outer evaluation.

```ts
//#ifdef SOME_DEF
console.log("Some Def")
//#else
console.log("Some def not defined");
//#endif

//#ifdef VALUE1
console.log("value 1");
//#ifdef VALUE2
console.log("value 2");
//#else
console.log("not value 2");
//#endif
//#endif
```

### #elif

This directive is only evaluated if none of the preceding `#if`, `#ifdef`, `#ifndef` or `#elif` branches
were included, at which point the Expression is evaluated. At most one branch of an `#if` / `#elif` / `#else`
chain is included (except in the chain of a misspelled `#if`, `#ifdef` or `#ifndef`, whose `#elif` is not
evaluated, and whose branches are all included or excluded with the enclosing block, as described in [Directives](#directives)).

```ts
//#ifdef VALUE1
console.log("value 1");
//#elif VALUE2
console.log("value 2");
//#else
console.log("not value 2");
//#endif
```

### #endif

This directive is used to terminate any previous `#if`, `#ifdef` or `#ifndef`.

See previous examples for the usage.

### #define

This directive is used to define (or overwrite) any previous definition. The name ends at whitespace or a `//`
comment, and may be in parentheses without whitespace inside them (as for `#ifdef`, which also allows it), so
`//#define(DEBUG)` and `//#define DEBUG// comment` define `DEBUG`; a name that contains other parentheses (such
as `NAME(arg)`, or `( NAME )`, whose name ends at the first space) is reported and nothing is defined.
Without a value the name is defined as `true`, otherwise the value is the rest of the line after the name (and
the whitespace after it) as a string, up to a `//` comment that follows whitespace, so
`//#define NEW_VALUE 1 // the value` defines `NEW_VALUE` as `"1"` (use `NEW_VALUE == 1` rather than
`NEW_VALUE === 1` in an `#if` expression). A `//` without whitespace before it is part of the value, so
`//#define URL http://host` defines `URL` as `"http://host"`.

```ts
//#define NEW_VALUE 1

//#define(DEBUG)
```

### #undef

This directive is used to un-define (remove) the named definition.

```ts
//#undef NEW_VALUE

//#undef(NEW_VALUE)
```

## Examples

```ts

//#ifdef DEBUG
import { _debugLog } from "./debug";
//#endif

//#ifdef TEST
//#define NOT_TEST 1
//#undef TEST_MODE
//#elif DEBUG
//#define TEST_MODE 1
//#undef NOT_TEST
//#endif

//#ifndef DEBUG
console.log("Not in debug mode");
//#endif
```

When processed and the evaluations are evaluated as `false` all lines of the code between the if directive
and the `#endif` will include a comment indicating why the code was "removed" (commented out)

```ts
//#ifdef DEBUG
//#:(!DEBUG) import { _debugLog } from "./debug";
//#endif
```

Only use the directives where a `//` starts a comment of the TypeScript code: inside a template literal or between the
tags of JSX, the directive lines and the commented out lines are part of the text, and an expression in a commented out
line is still evaluated (and may be changed by the encoding described below).

The label in the comment names the branch that excluded the line (for nested blocks, the outermost
excluded one):

- `#ifdef NAME` / `#ifndef NAME`: `(!NAME)`, such as `(!DEBUG)` above.
- `#if expr` / `#elif expr`: the expression in braces, `(!{expr})`, including any `//` comment after it.
- `#else`: a `!` in front of the branch before it, so `(!NAME)` or `(!expr)` when that branch was included
  (such as `(!DEBUG)` for the `#else` of an `#ifdef DEBUG` block that is included), or `(!!{expr})` when
  that branch was excluded too.

Any `(` or `)` in a label is written as `[` or `]`. The same label is used when a branch is excluded because
an earlier branch of the chain was included, so `(!{expr})` does not always mean that `expr` is false. The
label is not used to restore the line.

The rest of the line is kept as it is, unless the line (or its label) has an `@` or a `#`. Other tools read
annotations that start with one of them in any comment, and apply them to the code that follows: rollup, esbuild and
terser can remove the statement after a `#__PURE__`, TypeScript (with `stripInternal`) leaves the declaration after an
`@internal` tag out of the `.d.ts` file, and esbuild uses the `@jsx` settings for the whole file. Such a line is
therefore URL encoded, with `%40` for an `@`, `%23` for a `#` and `%25` for a `%`, and its label starts with a `%`:

```typescript
//#ifdef DEBUG
//#:(%!DEBUG) /** %40internal */
//#:(!DEBUG) export function dump() {}
//#endif
```

Restoring the line decodes it, so it always gives back the exact line. A line without the `%` in its label is never
decoded, so the lines that version 0.1.5 or earlier commented out are also restored as they were. These versions also
restore an encoded line, but do not decode it, so restore the files with the version that processed them (or a later
one).

## Errors and warnings

Problems are reported with the file and line, as `<file>:<line>: <message>`.

An `#if` or `#elif` expression that is not valid JavaScript, or that is missing (such as a bare `//#if`), is an
error, also inside an excluded block, for an `#elif` that is not evaluated because an earlier branch was
included (or because it belongs to the chain of a misspelled `#if`, `#ifdef` or `#ifndef`), and for an `#elif`
without a matching `#if`.
This includes a comment such as `// # if you need this`, which is an `#if` directive. An expression that assigns
to or deletes a name, or changes `this`, when it is evaluated (such as `//#if DEBUG = 1`) is an error too: an
`#if` is evaluated also inside an excluded block, and an `#elif` only when no earlier branch was included (and
never in the chain of a misspelled `#if`, `#ifdef` or `#ifndef`). The
processing stops without updating that file and the command exits with a non-zero exit code: the files
processed before it have already been updated and the remaining files are not processed, so run the command
again once the expression is fixed (or run `ts-preproc-restore` to restore the files).

The following are reported as warnings, and the processing continues:

- An unknown directive (such as `//#endfi`), as described in [Directives](#directives).
- An `#endif`, `#else` or `#elif` without a matching `#if`, `#ifdef` or `#ifndef`.
- A second `#else`, or an `#elif` after the `#else`, of the same block.
- An `#if`, `#ifdef` or `#ifndef` block (or its `#elif` or `#else` branch) that is not closed by an `#endif`, so it
  applies to the rest of the file. It is reported at the line of the directive that is not closed (such as
  `#else is not closed by an #endif`).
- An `#ifdef`, `#ifndef` or `#undef` without a name, or with a name that contains spaces, parentheses
  other than around it (such as `//#ifdef (A)(B)`, which checks the name `(A)(B)`) or a `:` (such as
  `//#ifdef DEBUG:why`, which checks the name `DEBUG:why`), and a `#define` without a name (such as a bare
  `//#define`, or `//#define // comment`) or with a name that contains parentheses (such as
  `//#define NAME(arg)`), which defines nothing, or a `:` (such as `//#define DEBUG:why`, which defines
  `DEBUG:why`).

The CLI also reports the following (beginning with `!!!`), and the processing continues:

- A group folder that is not found (or, for a glob pattern, that matches no folders with `.ts` files).
- A source group or definition group that is not in the configuration file (a definition group is
  not reported when only restoring), or no source group (when none is passed and the configuration
  file has no default group).
- No repo root, when `-R` is not passed, the current folder is not inside a git repo and the
  configuration file has no `repoRoot` (the current folder is then used).

It stops with an error (and a non-zero exit code) for a configuration file that is not found or is not
valid, a source group that is not an array of folder names (a source group without a value, such as
`null`, has no folders), or a repo root or group folder that is a file.

## Command line

The package has two commands:

```text
ts-preproc [<definitions> [<group>]] [-D <name>]* [-C <config file>] [-R <repoRoot>] [-restore]
ts-preproc-restore [<definitions> [<group>]] [-C <config file>] [-R <repoRoot>]
```

- `ts-preproc` restores the lines that an earlier run commented out, then applies the directives to the
  `.ts` files of the source group, writing the files that change.
- `ts-preproc-restore` (or `ts-preproc` with `-restore`) only restores the lines that an earlier run
  commented out, so the files are back in their original form (such as after a build). It only restores
  the files of its source group, so pass it the same `<definitions>`, `<group>`, `-C` and `-R` as that run.

The arguments are:

- `<definitions>`: a comma-separated list of the definition groups of the configuration file to apply
  (default: the `definition` of its `default`). When more than one of them defines a name, the first
  truthy value is used (or the last value, when none of them is truthy).
- `<group>`: the source group of the configuration file whose folders are processed (default: the `group`
  of its `default`). To pass a group, pass the definitions before it.
- `-D <name>`: defines the name (as `true`), which may be passed more than once.
- `-C <config file>` (or `-c`): the configuration file, relative to the current folder (default:
  `../pre-proc.json`, in the parent of the current folder).
- `-R <repoRoot>` (or `-r`): the folder that the group folders are relative to, relative to the current
  folder (see [Configuration file](#configuration-file)).
- `-h` (or `--help`): writes the help, without processing any files.

For example, in the `scripts` of a `package.json`:

```json
{
    "preproc": "ts-preproc -C ./preproc.json",
    "preproc-debug": "ts-preproc debug -C ./preproc.json",
    "preproc-restore": "ts-preproc-restore -C ./preproc.json"
}
```

The command exits with exit code 1 for invalid arguments (such as an unknown switch, or a `-D`, `-C`
or `-R` without its value), after writing the help, and with exit code 2 for a problem that stops it
(see [Errors and warnings](#errors-and-warnings)). Otherwise the exit code is 0, also when it reported
warnings or `!!!` messages, or processed no files: so a script with a misspelled source group does not
fail.

The files are read and written as UTF-8. A file that is not valid UTF-8 (such as one in Windows-1252) is
processed too, keeping its other bytes as they are.

## Configuration file

The configuration may define:

- Groups of source folders
- Named sets of definitions which can contain pre-defined defined values.
- Identifies the default Group and identified definitions.

The configuration file may start with a byte order mark, and may include `//` and `/* */` comments and
trailing commas; comment markers and commas inside a string (such as the `//` of a URL) are part of the
string, and a `/*` without its `*/` is an error.

The CLI processes the `.ts` files (including `.d.ts` files) in the folders of the group and their
sub-folders, except the files and sub-folders whose name starts with a `.` (a group folder whose own name
starts with a `.`, such as `./.config`, is processed). The files in `node_modules`
folders are processed too, and a folder that is linked into a group folder (with a symbolic link or
junction) is followed, so the files of its target are updated. A group folder may also be a glob
pattern (such as `./lib/*` or `./{lib,tools}/src`), which only matches folders (so `./lib/*` processes the
sub-folders of `lib`, but not the files directly in it); a folder that exists is used as is, so its name
may contain characters such as `(`, `)`, `{` or `}`. A `!(...)` pattern matches the folders with another
name, such as `./!(lib)` or `./lib/!(test|docs)` (also those whose name starts with a `.`, unless it lists
them, such as `./!(lib|.*)`); it can only list the names of folders, not a path (so `./!(lib/a)` does not
exclude `lib/a`, use `./lib/!(a)` for the other folders of `lib`). Any other leading `!` is part of the
folder name (it does not make a negative pattern, so `!lib` does not exclude `lib`). The folders are
relative to the repo root (a leading `/` or a drive letter does not make a group folder absolute), which is:

- the folder passed with `-R <repoRoot>`, otherwise
- the root of the git repo that contains the current folder (the closest folder with a `.git`,
  looking at most 11 folders up), otherwise
- the `repoRoot` of the configuration file.

So the `repoRoot` of the configuration file is only used when `-R` is not passed and the current
folder is not inside a git repo. A relative `-R` or `repoRoot` is relative to the current folder (not
to the configuration file).

```json
// ------------------------------
// Pre-processing group definitions
// ------------------------------
{
    "repoRoot": "../../..",
    "default": {
        "group": "ts-async",        // The source group
        "definition": "prod"        // comma separated list of definition groups
    },
    "groups": {
        "ts-async": [
            "./lib/src"
        ]
    },
    "definitions": {
        "prod": {
        },
        "debug": {
            "DEBUG": true
        },
        "test": {
            "TEST": true
        }
    }
}
```

## In-memory API

The package also exports the functions that apply the directives to a source in memory, for use by
other tools (such as [`@nevware21/rollup-pre-proc`](https://github.com/nevware21/ts-build-tools/tree/main/lib/rollup-pre-proc)):

- `getLines(text)` splits a text into lines (`ILine[]`), keeping the line ending of each line.
- `undefSrc(text)` restores the lines that an earlier run commented out, and `isCommentedOut(line)`
  returns `true` for a line that it restores.
- `convertFile(context, lines, report?)` applies the directives to the lines, updating the `value` of
  each excluded line, and returns `true` when any line changed. The `context` (an `IStateContext`,
  `{ defs: { ... } }`, the definitions to apply) is not changed, as a copy of its `defs` is used (of
  their own enumerable properties, also when `defs` is not a plain object, such as `process.env`), so a
  `#define` or `#undef` only applies to the rest of those lines. The names are matched case-sensitively, also
  those of `process.env` on Windows (where `process.env` itself ignores the case). `report(message, line)` is called for
  each warning (without it they are written to `console.error`), and an invalid `#if` / `#elif`
  expression throws an `IPreProcError`, whose `line` is the line number (starting at 1); the lines
  should then be discarded.
- `isDirective(line)` returns `true` when a line is a directive line, that is a `//` comment that starts
  with one of the directives (as described in [Directives](#directives)), also one that `convertFile`
  reports as an unknown directive because of the text after the keyword (such as `//#endif DEBUG`,
  `//#ifdefDEBUG` or `//#endifDEBUG`).

It also exports the functions the CLI uses to read a configuration file:

- `parseConfigText(text)` parses the text of a configuration file (an `IPreProcFile`).
- `findRepoRoot(folder, quiet?)` returns the root of the git repo that contains the folder, as the CLI
  looks for it (or `null`). The path is not normalized (such as `src/../..` for `src`, or
  `<folder>/..`), so use `path.resolve` to compare it.
- `addDefinitionGroups(defs, config, groupNames)` adds the definitions of the definition groups to
  `defs`, as the CLI does, and returns the names that are not definition groups of the configuration.

And `preProcess(cwd, args)` runs the `ts-preproc` command with the arguments, relative to the `cwd`
folder. As the command does, it ends the process with exit code 1 (`process.exit(1)`) for invalid
arguments (such as an unknown switch, or `null` arguments), after writing the help, while it throws an `Error` for any other
problem that stops it (such as a configuration file that is not found, or an invalid `#if` expression). It loads the CLI (`dist/bin/ts-preproc.js`, which includes `fast-glob`) when it is called, so the
other functions do not load it, and only the CommonJS builds (`main`) support it: the ES module builds
(`module`) do not refer to the CLI, and their `preProcess` throws an error. A bundler that bundles a
CommonJS build includes the CLI (and `fast-glob`) too, unless it leaves `dist/bin/ts-preproc.js` out.

The `es5` builds only use ES5 syntax, but need Node.js (they use its `fs`, `path` and `vm` modules) with
a `Proxy` (ES2015), which an `#if` expression is evaluated with. The type declarations can be used with
TypeScript 2.9 or later.

```ts
import * as fs from "fs";
import { convertFile, getLines, LineEnding, undefSrc } from "@nevware21/ts-preproc";

const fileName = "src/index.ts";
const source = fs.readFileSync(fileName, "utf8");

const lines = getLines(undefSrc(source));
convertFile({ defs: { DEBUG: true } }, lines, (message, line) => {
    console.warn(`${fileName}:${line}: ${message}`);
});

const endings: { [ending: number]: string } = { [LineEnding.Unix]: "\n", [LineEnding.Mac]: "\r", [LineEnding.Win]: "\r\n" };
const result = lines.map((line) => line.value + (endings[line.ending] || "")).join("");
```

## License

MIT, see [LICENSE](https://github.com/nevware21/ts-build-tools/blob/main/LICENSE). The third-party packages
that are bundled into the `dist` files (such as `fast-glob` in the CLI) are listed with their licenses in
`dist/THIRD-PARTY-NOTICES.txt`.
