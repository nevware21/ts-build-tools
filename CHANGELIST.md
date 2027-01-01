# Unreleased

## Changelog

# v0.2.0 Dec 31st, 2026

## Changelog

- [Feature] Added the new `@nevware21/rollup-pre-proc` package, a Rollup plugin that applies the `ts-preproc` directives in memory during the build.
  - Applies the directives to each source file (`transform` hook), with source map support.
  - Supports Rollup 3, 4 and 5 (the `rollup` peer dependency is `>=3.0.0 <6.0.0`).
  - Can also remove the remaining preprocessor comments from each output chunk (`processBundle`, `renderChunk` hook), also with `output.compact`; this cleanup pass does not evaluate directives.
  - Definitions can be passed directly and/or loaded from a `ts-preproc` JSON config file (which `definitionGroups` requires), which is re-read on each build and watched in watch mode. A module that rollup restores from its cache (such as when a build passes the `cache` of an earlier build) is transformed again when the build has other definitions, `removeExcluded`, `sourceMap` or Rollup `jsx` input option (also with several instances of the plugin, and when another plugin, such as `@rollup/plugin-commonjs`, answers that the cached module can be used). With `rollup-plugin-typescript2` listed after the plugin, the modules whose code the plugin changed are transformed again in every build, as `rollup-plugin-typescript2` would otherwise type-check them with all of their blocks (except a module that is only imported for its types, see the README).
  - Per-file processing can be limited to the folders of a config file source group (`sourceGroup`), resolved as the CLI resolves a group folder that exists (the plugin does not match glob patterns), also when a module, one of its folders, `cwd` or a group folder is reached through a symbolic link or junction, with a warning for each folder that does not exist when the build starts (the modules of a folder created during the build are still matched), and a warning at the end of a build in which no module is in the group (such as when rollup bundles the JavaScript that `tsc` wrote to another folder), or none of them matches the `include` / `exclude` patterns.
  - Excluded code is commented out by default, or completely removed with `removeExcluded: true`.
  - Files in `node_modules` are not processed by default (a package linked into `node_modules`, such as a workspace package, and imported by its name is usually processed, as the resolver that finds it, such as `@rollup/plugin-node-resolve`, gives its real path). The `include` / `exclude` patterns are matched against the module id without its query (such as `?commonjs-proxy`) or, on Windows, the `\\?\` prefix of a long path, and a module whose id is not an absolute path (such as a virtual module) is not in a `sourceGroup`.
  - Reports the `ts-preproc` warnings as rollup warnings and fails the build for an invalid `#if` / `#elif` expression, with the module and line. A definition group that is not in the config file is also reported as a warning.
  - Can also be used in Vite, for the build and the dev server: it runs before the plugins of Vite (`enforce: "pre"`), which compile TypeScript without keeping the directives.
  - The source maps have a mapping for each word (MagicString's `hires: "boundary"`). For a module whose lines are only commented out the plugin returns a `null` map ("the code was not moved") with Rollup 4.55 or later, which keeps the mappings as accurate and takes less time and memory, unless the code of a commented out line may still be used (such as after the end of a block comment or template literal, in a `.jsx` or `.tsx` module, or in any module when rollup's `jsx` option is set), the line ends with a CR only (before Rollup 5.0.3, as the earlier versions only count an LF as the end of a line) or the build has more than one instance of the plugin (as a later one may restore the line). The lines of the maps are counted as the version of rollup counts them: Rollup 5.0.3 and later also count a CR, a line separator (U+2028) and a paragraph separator (U+2029) as the end of a line. The maps can be turned off with `sourceMap: false` (a module whose code is not moved, as its lines are only commented out, then keeps its mappings, while rollup reports a `SOURCEMAP_BROKEN` warning for one whose code is moved, such as by `removeExcluded` or in the cases above); the `processBundle` cleanup only generates them for an output with `sourcemap` set.
  - Exports the `rollupPreProc` plugin factory (there is no default export, and its options are the `IRollupPreProcOptions` type), and `processSource` and `buildContext` (with the `IProcessSourceOptions` and `IProcessResult` types) for other tools.
- [Breaking] `@nevware21/ts-preproc`
  - `preProcess` is now only available from the CommonJS builds (`main`), where it loads the CLI script; in the ES module builds (`module`) it throws an error. The library builds no longer include `globby` (from about 104 KB to about 15 KB), and the ES module builds do not refer to the CLI script, so a bundler does not include it.
  - The `ts-preproc` CLI script (`dist/bin/ts-preproc.js`) only runs the command when it is run; loading it with `require` no longer runs the command, and returns its exports (`preProcess`) instead.
  - Now requires Node.js 18 or later (the `engines` field), as the CI already did.
- [Feature] `@nevware21/ts-preproc`
  - Now exports its in-memory processing API (`getLines`, `convertFile`, `undefSrc`, `isCommentedOut`, `isDirective`, `LineEnding` as a regular (runtime) enum, and the related types) and its configuration helpers (`parseConfigText`, `findRepoRoot` and `addDefinitionGroups`) for use by other tools.
  - Warnings and errors now include the file and line (`<file>:<line>: <message>`), with clearer messages for an `#endif` / `#else` / `#elif` without a matching `#if`, `#ifdef` or `#ifndef` and for an `#ifdef` / `#ifndef` / `#undef` / `#define` without a name (which were reported as unknown directives, except one followed by only a `//` comment, which used the comment as the name, so `//#define // comment` defined the name `//` and `//#ifdef // comment` checked the name `// comment`), and a `#define` name that contains parentheses (such as `//#define NAME(arg) 1`, which defined `NAME(arg)`; it now defines nothing), a second `#else`, an `#elif` after the `#else` of a block, a block that is not closed by an `#endif`, an `#ifdef` / `#ifndef` / `#undef` name that contains spaces (or parentheses other than around it, such as `(A)(B)`) or a `:`, and a `#define` name that contains a `:` (such as `//#ifdef DEBUG:why` and `//#define DEBUG:why`, which still check and define the name `DEBUG:why`, as in 0.1.5) are now also reported.
  - The CLI now reports a group folder that is not found (or a glob pattern that matches no folders with `.ts` files), a source group or definition group that is not in the configuration file (definition groups are not reported when only restoring), and no source group (when none is passed and the configuration file has no default group). It stops with a clearer error for a configuration file that is not valid (with its name), a source group that is not an array of folder names (a source group without a value, such as `null`, still has no folders) or a group folder that is a file, and now also stops with an error for a configuration file that is not an object (such as `[]`, which was ignored) or a repo root that is a file (where no files were found).
  - The `ts-preproc` and `ts-preproc-restore` commands now write their help for `-h` and `--help`, with exit code 0 (they were reported as unknown switches).
- [Bug] `@nevware21/ts-preproc`
  - The annotations of a commented out line still applied to the other code, as other tools read them in any comment: rollup, esbuild and terser could remove the statement that follows a `#__PURE__`, TypeScript (with `stripInternal`) left the declaration that follows an `@internal` tag out of the `.d.ts` file, and esbuild and Oxc used its `@jsx` settings. A line that has an `@` or a `#` is now URL encoded when it is commented out, with a `%` at the start of its label (such as `//#:(%!DEBUG) /** %40internal */`), and decoded when it is restored, so it always has its exact text again. The other lines are commented out as before, and the lines that 0.1.5 commented out are restored as they were. As 0.1.5 restores an encoded line without decoding it, restore the files with the version that processed them (or a later one).
  - `#ifndef` checked the processing context instead of the defined symbols, so `#ifndef` blocks were always included, even when the symbol was defined.
  - `#elif` and `#else` could include more than one branch of an `#if` / `#elif` / `#else` chain; now only the first branch whose condition is true is included (except in the chain of a misspelled `#if`, `#ifdef` or `#ifndef`, whose branches are all included or excluded with the enclosing block, see below).
  - The `#ifdef(NAME)`, `#ifndef(NAME)`, `#ifdef (NAME)` and `#ifndef (NAME)` forms checked for a name that included the parentheses.
  - `#define` and `#undef` inside an included block nested in an excluded block were still applied.
  - Other comments starting with `//#` or `// #` were treated as unknown directives and never commented out; they are now processed like other lines (except a misspelled `#ifdef`, `#ifndef` or `#endif` directly followed by a word, such as `//#ifdefDEBUG` or `//#endifDEBUG`, see below), and are still reported (as likely misspelled directives) when a word follows the `#` (others, such as `//#####` or `//#!x`, are no longer reported), except for `#region`, `#endregion`, `# sourceMappingURL=`, `# sourceURL=`, `# debugId=`, `# allFunctionsCalledOnLoad` and annotations such as `#__PURE__` and `#__NO_SIDE_EFFECTS__`.
  - A name that is not defined made the whole `#if` / `#elif` expression false (so `#if !DEBUG` was excluded when `DEBUG` was not defined); it now evaluates as `undefined`.
  - `this` in an `#if` / `#elif` expression also had the properties that every object inherits, so `"toString" in this` was true; it now only has the defined names. `arguments` (which was that of the function that evaluated the expression) is now a name that is not defined, unless it is defined.
  - An `#if` / `#elif` expression followed by a `//` comment failed with a syntax error and stopped the CLI; a `//` comment is now allowed after the expression (also after the `;` that may end it). An expression that is not valid JavaScript still stops the CLI with a non-zero exit code (without updating the file), now with the file and line, including an `#elif` that is not evaluated because an earlier branch was included, an expression inside an excluded block, or an `#elif` without a matching `#if` (which was reported as an unknown directive). The message now describes the expression itself (such as `Unexpected end of input` for `A &&`, where 0.1.5 reported `Unexpected token ';'`, an error of the code that wraps the expression).
  - An `#if` / `#elif` expression that assigns to or deletes a name (such as `#if DEBUG = 1`, for `DEBUG == 1`) changed the definitions, or created a global variable, for the following directives (and files); it is now an error, as is an expression that changes `this` (the definitions, such as `Object.freeze(this)`).
  - An `#if` / `#elif` expression followed by a `;` and more code (such as `DEBUG; TEST`) was evaluated as the part before the `;`, ignoring the rest; it is now an error, so the CLI stops with a non-zero exit code for a file that has one.
  - A `//` comment after an `#ifdef`, `#ifndef` or `#undef` name was treated as part of the name, so `//#ifdef DEBUG // comment` was always excluded.
  - A `//` comment after a `#define` value was part of the value, so `//#define LEVEL 2 // the level` defined `LEVEL` as `"2 // the level"` (and `//#define FLAG // a flag` defined `FLAG` as `"// a flag"`, rather than `true`); the value now ends at a `//` comment that follows whitespace (a `//` without whitespace before it, such as in `http://host`, is still part of the value, while a value that starts with `//` is a comment, so `//#define CDN //cdn.host/lib` now defines `CDN` as `true`).
  - An `#else` or `#endif` followed by a `//` comment (such as `//#endif // DEBUG`) was reported as an unknown directive and ignored, so it did not end the block; a `//` comment is now allowed after them.
  - A tab (or other whitespace than a space, such as a non-breaking space) after a directive (such as `//#ifdef<tab>DEBUG`) was reported as an unknown directive and ignored, `#undef(NAME)` and `#define(NAME)` were not recognized (unlike `#ifdef(NAME)`), `#define (NAME)` and `#undef (NAME)` used the name with its parentheses and `#define NAME// comment` defined `NAME//` (as `"comment"`) (they now define and remove `NAME`, which `#ifdef (NAME)` and `#ifdef NAME// comment` now also check), a tab (or other whitespace than a space) between a `#define` name and its value was part of the name (so `//#define X<tab>1` defined `X<tab>1` as `true`; it now defines `X` as `"1"`), and a `#define` with more than one space before the name defined an empty name.
  - An `#ifdef` or `#ifndef` without a name (also one directly followed by a `//` comment, such as `//#ifdef// TODO`) was ignored, so its `#endif` ended the enclosing block; it now opens a block for an empty name, which is never defined (so an `#ifdef` block is excluded and an `#ifndef` block is included).
  - A bare `#if` or `#elif` (without an expression), or one directly followed by a character that cannot be part of a name (such as `//#if!DEBUG` or `//#if;`), was reported as an unknown directive and ignored, so the `#endif` of an `#if` ended the enclosing block, and the lines after an `#elif` stayed in the previous branch; the character (except `:`) now starts the expression (so `//#if!DEBUG` is `//#if !DEBUG`), and a missing expression is now an error, as an expression that is not valid JavaScript is, with the message `the expression is missing`. This includes an expression that is only `;` or a `/* */` comment (such as `//#if ;`), which was evaluated as `false` without a warning (so the block was excluded), and one that is only a `//` comment (such as `//#if // TODO`), which already stopped the CLI, with a syntax error of the code that wraps the expression.
  - A misspelled `#if`, `#ifdef` or `#ifndef` (such as `//#ifdef!DEBUG`, `//#ifdefDEBUG`, `//#ifndef-X` or `//#if$X`) was reported as an unknown directive and ignored, so its `#endif` ended the enclosing block, and the rest of that block's lines were included; it is still reported, and now starts a block whose lines (also those of its `#elif` and `#else` branches) are included or excluded with the enclosing block. Its block also ends at an `#endif` followed by other text (such as `//#endifDEBUG`). The `//#ifdef:<comment>` ... `//#endif:<comment>` form of the 0.1.5 README does not start a block, and is still reported and otherwise ignored, except that an `#endif:<comment>` ends the block of a misspelled `#if`, `#ifdef` or `#ifndef`.
  - Restoring a commented-out empty line whose trailing space had been removed (such as by an editor) joined it with the next line, so the empty line was lost and a commented-out next line was not restored (with CRLF line endings, the `\r` of the empty line was removed instead).
  - Restoring a file took several seconds when it had tens of thousands of empty lines, or of U+2028 or U+2029 characters, in a row.
  - The CLI failed with a JSON error for a configuration file with a trailing comma followed by a `//` comment.
  - The CLI failed with a JSON error for a configuration file that starts with a byte order mark.
  - The CLI removed a `//` inside a string of the configuration file (such as the `//` of a URL) and the rest of its line as a comment, and a comma followed by another comma, a `}` or a `]` inside a string (so `"a,,b"` was read as `"a,b"`); it now also accepts `/* */` comments (a `/*` without its `*/` is an error).
  - The position (line and column) of a JSON error in a configuration file was that of the text after its comments were removed; the comments and the removed commas are now replaced by spaces, so it is the position in the file.
  - The CLI appended an absolute repo root (`-R`, or the `repoRoot` of the configuration file) to the current folder, so the source group folders were not found; an absolute one is now used as is (a relative one is still relative to the current folder).
  - The CLI processed none of the files of a source group folder whose path (including the repo root) contained parentheses or braces, such as `C:/Program Files (x86)/...`, as the path was used as a glob pattern. A group folder that exists is now used as is, and one that does not exist is still a glob pattern (such as `./lib/*` or `../tools/*`), matched relative to the repo root, so that the characters of the repo root's path are not read as a pattern (a leading `!` is part of the folder name, except that of a `!(...)` pattern, such as `./!(lib)`).
  - The CLI also processed files other than the `.ts` files for a glob pattern with a `|` outside parentheses (such as the `README.md` for `./READ*|lib`); it now only processes the `.ts` files.
  - The CLI looked for the git repo root also when `-R` was passed and the configuration file had no `repoRoot`, so it reported `!!! Unable to locate the repo root` outside a git repo; it also reported it when the `repoRoot` of the configuration file was used, and reported it twice when neither `-R` nor that `repoRoot` was set.
  - `preProcess(cwd, args)` read a relative configuration file and looked for the git repo root relative to the current folder instead of `cwd`.
  - The CLI ignored a `-D`, `-C` or `-R` switch without its value as the last argument (such as `ts-preproc -C`, which then used the default configuration file), and used a following switch as its value (such as `-D` as the configuration file for `ts-preproc -C -D DEBUG`); it is now an invalid argument (exit code 1, after writing the help). The help now also lists `-restore` and the `-c` and `-r` forms, and `preProcess` writes it with the `ts-preproc` name (rather than `ts-preProccess`), also for `null` arguments (which failed with a `TypeError`).
  - The CLI replaced the bytes that are not valid UTF-8 (such as those of a Windows-1252 file) in each file that it updated; they are now kept as they are.
  - The es5 builds contained ES2015 and later syntax (from the bundled `globby`); they now only use ES5 syntax (they still need Node.js, with `Proxy`).
- [Feature] `@nevware21/publish-npm`
  - Now supports staged publishing: `-stage` stages the packages with `npm stage publish` (npm 11.15.0 or later with Node.js 22.14.0 or later), and lists the command that approves each of them.
  - Now has a `-tag <tag>` switch, as npm 11 and later need a tag to publish a pre-release version or one that is lower than the latest version. The help now also lists `-test`.
  - A group of the configuration can now also be an object with its own `stage` (`true` or `false`) and `tag`, and the folders as its `packages`.
- [Bug] `@nevware21/publish-npm`
  - Hid the output of npm, so npm could not ask for the two-factor authentication, and only an access token that bypasses it could be used.
  - Published the packages before one that was not packed; it now checks every package of the group first. It also passes the path of each package to npm in quotes and with a leading `./`, so a folder name can contain spaces.
  - Stopped with `The "path" argument must be of type string` when there is no `publish-groups.json`; it now reports that it can't find the file.
  - Published the packages when the `--` before `-test` was missing (`npm run <script> -test`), as npm 11 and older don't pass the switch on; it now stops.
  - Used the default configuration file for a `-C` without a file, and reported success for a group that doesn't exist; both are now errors.
  - Failed with a JSON error for a configuration file with a trailing comma followed by a `//` comment (such as `"./lib/a", // the last one`).
  - Failed with a JSON error for a configuration file or `package.json` that starts with a byte order mark.
  - Ignored the line after an empty `//` comment in the configuration file, so a package on that line was not published.
  - Removed a `//` inside a string of the configuration file (such as a `repoRoot` of `//server/share`) and the rest of its line as a comment, so it failed with a JSON error, and a comma followed by a `}`, a `]` or another comma inside a string.
  - Appended an absolute `repoRoot` of the configuration file to the current folder (except a Windows path with a drive letter, such as `C:/repo`), so the packages were not found; an absolute one is now used as is (a relative one is still relative to the current folder).
- [Bug] `@nevware21/coverage-tools`
  - `merge-coverage` found no coverage files in a coverage root (`-c`) whose path contained a backslash (such as a Windows path) or a glob character (such as the parentheses of `C:/Program Files (x86)/...`), as the path was used as part of the glob pattern, and then replaced the merged `coverage-final.json` with an empty one (with exit code 0); the path is no longer read as a pattern.
  - `merge-coverage` also found no coverage files in a coverage root whose path contained `report` (such as `my-reports/coverage`), as it skips the files with `report` in their path, and replaced the merged `coverage-final.json` with an empty one; it now only checks the part of the path below the coverage root.
  - `merge-coverage` also skipped the coverage file of a folder whose name only ends with `coverage` (such as `node-coverage/coverage-final.json`), as if it was a merged file; it now only skips the one of a folder that is named `coverage`.
  - `merge-coverage` also merged its own merged `coverage-final.json` of the earlier runs in a coverage root that is passed as a path that does not end with `coverage` (such as `-c results`, or `-c .` in a folder named `coverage`), so the hit counts increased with each run and the files that were no longer covered were kept; the `coverage-final.json` directly in the coverage root is now only used when there are no others to merge, and never when the coverage root is a folder named `coverage`.
  - `merge-coverage` replaced the merged `coverage-final.json` with an empty one whenever it found no coverage files to merge (such as when the only one is `coverage/coverage-final.json`); it now reports that there are none and writes nothing (the exit code is still 0).
  - `merge-coverage` removed a `//` inside a string of a coverage file (such as in a URL or the source of a source map) and the rest of its line as a comment (which failed with a JSON error), and a comma followed by a `}`, a `]` or another comma inside a string; a coverage file is now read as JSON, and the comments and trailing commas outside the strings are only removed from a file that is not valid JSON (where an empty `//` comment no longer removes the line that follows it, and a trailing comma followed by a `//` comment no longer fails).
  - `merge-coverage` failed with a JSON error for a coverage file that starts with a byte order mark.
  - `merge-coverage` now reports that a coverage root that is a file is not a folder (the exit code is 2).
  - `merge-coverage` did not name the coverage file that it could not read or merge (such as one that was not completely written); its error now includes the path of the file (the exit code is still 2).
  - `merge-coverage` wrote the report page of a source file outside of the `report` folder when the path of the file had a `..` in it (such as `../lib/a.js`, in a coverage file that also has `src/b.js`); it is now always written in the `report` folder (the merged `coverage-final.json` keeps the path as it is), and `merge-coverage` stops with an error (exit code 2) rather than writing a page anywhere else.
- [Bug] The packages did not include the `LICENSE` file; each package now copies it before it is packed (in its `prepack` script).
- [Tooling] The `lint` and `test:node` scripts of the repo's root `package.json` ran a Grunt task that doesn't exist and the `test:node` script of the `lib` folder, which has no `package.json`; they now run `rush lint` and the new `rush test:node` command.
- [Package]
  - `@nevware21/ts-preproc` no longer includes its `tsconfig.json`, or the source maps of its CLI scripts (about 570 KB each in 0.1.5, mostly of the bundled `globby`).
  - `@nevware21/ts-preproc` now includes `dist/THIRD-PARTY-NOTICES.txt`, which lists the third-party packages bundled into its `dist` files (such as `fast-glob` and its dependencies) with their licenses. `@nevware21/coverage-tools` now has one too.
  - `@nevware21/coverage-tools` and `@nevware21/publish-npm` no longer include their `tsconfig.json`, or the source map of their CLI script (about 560 KB and 170 KB).
- [Docs]
  - Removed the `//#<Directive>:<Comment>` form from the `@nevware21/ts-preproc` README, as it was never implemented (in 0.1.5 a directive keyword directly followed by `:` and a comment, such as `//#endif:done`, was reported as an unknown directive and ignored, as it still is, except that an `#endif:<comment>` now ends the block of a misspelled `#if`, `#ifdef` or `#ifndef`; a comment after the name or expression, which its grammar also allowed, such as `//#ifdef DEBUG:why`, was and still is part of the name or expression), and documented the command line, the in-memory API, the repo root used for the source group folders and the comments allowed in the configuration file.
  - The `@nevware21/publish-npm` README now describes the command line and staged publishing.
  - The `@nevware21/ts-preproc` type declarations now include the documentation comments.
- [Dependencies]
  - `@nevware21/ts-preproc` no longer installs `@nevware21/ts-utils`, which was already bundled into its builds (it is now a devDependency, `0.21.4` or later).
  - Updated the bundled `@nevware21/ts-utils` to `0.21.4`, in the builds of `@nevware21/ts-preproc` and the CLI scripts of `@nevware21/coverage-tools` and `@nevware21/publish-npm`.
  - `@nevware21/ts-preproc` no longer installs or uses `globby`: the `ts-preproc` and `ts-preproc-restore` CLI scripts now bundle `fast-glob` (a devDependency), which `globby` uses to match the patterns, so the glob patterns of the group folders match in the same way. The latest `globby` declares that it needs Node.js 22, while `fast-glob` supports Node.js 8.6 and later.
  - `@nevware21/coverage-tools` no longer uses `globby` (which it installed, and also bundled into its CLI script): `merge-coverage` now finds the `coverage-final.json` files with the file system functions of Node.js. As before, it follows the links to other folders (now except a link to a folder that it is in) and skips the files and folders whose name starts with a `.`.

[Full changelog](https://github.com/nevware21/ts-build-tools/compare/0.1.5...0.2.0)

# v0.1.5 May 13th, 2026

## Changelog

- [Breaking][Tooling] Updated the CI Node.js matrix to `18`, `20`, `22`, and `24`; removed Node.js `16`.
  - Why: Node.js 16 is EOL and current dependencies (for example `@pnpm/error` and `puppeteer`) now require Node.js 18+.
  - Why: CI started failing on Node.js 16 because required runtime features like `structuredClone` are not available.

[Full changelog](https://github.com/nevware21/ts-build-tools/compare/0.1.4...0.1.5)

# v0.1.4 Nov 18th, 2024

## Changelog

- [#48](https://github.com/nevware21/ts-build-tools/issues/48) [Bug] Error message dumps entire script on error #48 [#49](https://github.com/nevware21/ts-build-tools/pull/49)

[Full changelog](https://github.com/nevware21/ts-build-tools/compare/0.1.3...0.1.4)

# v0.1.3 Nov 17th, 2024

## Changelog

- [#40](https://github.com/nevware21/ts-build-tools/issues/40) [Bug] publish-npm with no config file #40 [#41](https://github.com/nevware21/ts-build-tools/pull/41)

[Full changelog](https://github.com/nevware21/ts-build-tools/compare/0.1.2...0.1.3)

# v0.1.2 Nov 17th, 2024

## Changelog

- [#37](https://github.com/nevware21/ts-build-tools/issues/37) [Bug] Update the default location of the package-groups.json
- Added support for auto locating the repo root when not specified

[Full changelog](https://github.com/nevware21/ts-build-tools/compare/0.1.1...0.1.2)

# v0.1.1 Nov 16th, 2024

## Changelog

- [#34](https://github.com/nevware21/ts-build-tools/issues/34) [Bug] The bin files are not created correctly on install #34 [#35](https://github.com/nevware21/ts-build-tools/pull/35)

[Full changelog](https://github.com/nevware21/ts-build-tools/compare/0.1.0...0.1.1)

# v0.1.0 Nov 16th, 2024

## ChangeLog

Initial release of all CLI tools as separate packages, this initial release is to primarily support the release process for the @nevware21 projects.

To date these tools have existed within the individual repo's ( [`@nevware21/ts-utils`](https://github.com/nevware21/ts-utils); [`@nevware21/ts-async`](https://github.com/nevware21/ts-utils); [`@nevware21/grunt-plugins`](https://github.com/nevware21/grunt-plugins); and [`@nevware21/tripwire`](https://github.com/nevware21/tripwire) ) is various forms and mostly the same set of features. As individually released projects the code has been refactored to be more generic while still providing the same functionality. Moving forward these tools will be extended as required, including any community requests.

-  @nevware21/coverage-tools
  - merge-coverage

- @nevware21/ts-preproc
  - ts-preproc
  - ts-preproc-restore

- @nevware21/publish-npm
  - publish-npm
