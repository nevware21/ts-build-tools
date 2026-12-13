/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * The definitions of a definition group: the defined names and their values (`true` for a name
 * that is only checked with `#ifdef` or `#ifndef`, or any JSON value for an `#if` expression).
 */
export interface IGroupDefines {
    [key: string]: any;
}

/**
 * The source groups of a configuration file: the folders of each group, relative to the repo root.
 */
export interface IGroups {
    [key: string]: string[];
}

/**
 * The definition groups of a configuration file, by name.
 */
export interface IDefinitions {
    [key: string]: IGroupDefines;
}

/**
 * The defaults of a configuration file, used when they are not passed.
 */
export interface IPreProcDefaults {
    /**
     * The source group to process.
     */
    group?: string;

    /**
     * The definition groups to apply, as a comma-separated list of names.
     */
    definition?: string;
}

/**
 * A ts-preproc configuration file, as returned by `parseConfigText`.
 */
export interface IPreProcFile {
    /**
     * The repo root, relative to the current folder unless it is absolute; it is only used when
     * the repo root is not passed (`-R`) and the current folder is not inside a git repo.
     */
    repoRoot?: string;

    /**
     * The source group and definition groups used when they are not passed.
     */
    default?: IPreProcDefaults;

    /**
     * The source groups.
     */
    groups?: IGroups;

    /**
     * The definition groups.
     */
    definitions?: IDefinitions;
}
