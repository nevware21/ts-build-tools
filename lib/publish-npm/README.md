<h1 align="center">@nevware21/publish-npm</h1>
<h2 align="center">Tools to automate the publishing packages to npm.</h2>

![GitHub Workflow Status (main)](https://img.shields.io/github/actions/workflow/status/nevware21/ts-build-tools/ci.yml?branch=main)
[![npm version](https://badge.fury.io/js/%40nevware21%2Fpublish-npm.svg)](https://badge.fury.io/js/%40nevware21%2Fpublish-npm)
[![downloads](https://img.shields.io/npm/dt/%40nevware21/publish-npm.svg)](https://www.npmjs.com/package/%40nevware21/publish-npm)
[![downloads](https://img.shields.io/npm/dm/%40nevware21/publish-npm.svg)](https://www.npmjs.com/package/%40nevware21/publish-npm)

## Description

Simple tools for automating the publishing of packages to npm.


### Quick Start

Install the npm packare: `npm install @nevware21/publish-npm --save-dev`

> It is suggested / recommended that you use the following definition in your `package.json` so that you are compatible with any future releases as they become available
> we do not intend to make ANY known breaking changes moving forward until v2.x 
> ```json
> "@nevware21/publish-npm": ">= 0.2.0 < 2.x"
> ```

Create a configuration file with your group settings, where the
- `default` identifies the default group when no group is passed on the command line
- each `group` identifies the path to the repo where the `package.json` will be loaded to obtain the `name`

```json
// ------------------------------
// NPM Publish group definitions
// ------------------------------
{
    "repoRoot": "../../..",
    "default": "all",
    "groups": {
        "all": [
            "./lib/pre-proc",
            "./lib/coverage-tools",
            "./lib/publish-npm"
        ],
        "preProc": [
            "./lib/pre-proc"
        ],
        "mergeCoverage": [
            "./lib/coverage-tools"
        ],
        "npmPublish": [
            "./lib/publish-npm"
        ]
    }
}
```
And then just used the helper in your package.json

```json
{
    "scripts": {
        "publish-npm": "publish-npm groupName"
    }
}
```

A group can also be an object with its own settings, where the
- `packages` are the folders of the packages
- `stage` (`true` or `false`) stages the packages rather than publishing them when it is `true`, see
  [Staged publishing](#staged-publishing)
- `tag` is the dist-tag of the packages

```json
{
    "groups": {
        "release": {
            "stage": true,
            "packages": [
                "./lib/pre-proc",
                "./lib/publish-npm"
            ]
        },
        "beta": {
            "stage": true,
            "tag": "beta",
            "packages": [
                "./lib/pre-proc"
            ]
        }
    }
}
```

The `-stage` and `-tag` of the command line are used before the settings of the group, so `-stage` also stages a group
with `"stage": false`. An unknown or invalid setting is an error, and nothing is published. So is a group that doesn't
exist, or a `stage` or `tag` that is not inside a group.

Each package must already be packed (with `npm pack`), as the command publishes the `.tgz` file in the folder of each
package of the group, in the order of the group. Nothing is published when one of the files is missing.

### Command line

```
publish-npm [-C <file>] [-stage] [-tag <tag>] [-test] [<group>]
```

| Argument | Description |
| -------- | ----------- |
| `<group>` | The group to publish, defaults to the `default` of the configuration file |
| `-C <file>` | The configuration file, defaults to the `publish-groups.json` of the current folder or the nearest folder above it (up to the root of the repo) |
| `-stage` | Stages the packages rather than publishing them (as the `stage` of a group does), see [Staged publishing](#staged-publishing) |
| `-tag <tag>` | The dist-tag of the packages, used rather than the `tag` of the group (npm's default is `latest`). npm 11 and later need one for a pre-release version, or one that is lower than the latest version |
| `-test` | Runs npm with `--dry-run`, so nothing is published or staged |

When these are passed to a script of the `package.json` they must follow a `--`, such as `npm run publish-npm -- -test`.
Without it npm 11 and older don't pass them on, so `publish-npm` stops when npm kept a `-stage` or `-test` (npm 12 stops
with its own error for these). In PowerShell, the npm of some Node.js versions (such as 22.14.0) removes the `--`, so use
`'--'` there. npm also uses `-tag` and `-c` itself (as `--tag` and `--call`), on every version, so `publish-npm` can't
tell when it kept them: the `tag` of the group is then used rather than the lost `-tag`, and the default configuration
file rather than the lost `-c <file>`.

### Staged publishing

With `-stage`, or a group with `"stage": true`, each package is staged with
[`npm stage publish`](https://docs.npmjs.com/staged-publishing), which doesn't need two-factor authentication (2FA).
A maintainer then approves the staged packages with 2FA, and only then they are published:

1. Run `publish-npm -stage`, which lists the `npm stage approve <stage-id>` command of each package. Add `-test` for a
   trial run, which doesn't stage anything.
2. Check the packages, in the Staged Packages tab on [npmjs.com](https://www.npmjs.com) or with
   `npm stage view <stage-id>` and `npm stage download <stage-id>`.
3. Approve them on npmjs.com or with the listed commands, in the order of the group, so a package is published after
   the ones that it depends on.

It needs npm 11.15.0 or later (such as `npm install -g npm@11`) with Node.js 22.14.0 or later. Also note that:

- A version which is already staged can't be staged again, so reject it first (`npm stage reject <stage-id>`) to stage
  a new build or use another tag.
- npm publishes a placeholder version (`0.0.0-stage`) of a package that doesn't exist yet when it is staged, so its name
  is public before it is approved.
- The normal output of npm is always shown, also with `npm run -s` or the `json` setting of npm, as it has the stage ids.

### Publishing without staging

Otherwise the packages are published directly with `npm publish`, which asks for the 2FA of each package in the
terminal. npm [plans](https://github.blog/changelog/2026-07-31-restricting-npm-bypass-2fa-granular-access-tokens/) to stop
direct publishing with an access token that bypasses 2FA (its target is January 2027), so stage the packages where there
is no terminal, such as in a CI build.
