/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * A group of the `publish-groups.json` with its own settings, a group without any is an array of folders
 */
export interface IPublishGroup {
    /**
     * The folders of the packages, in the order in which they are published
     */
    packages: string[];

    /**
     * Stage the packages of this group (`npm stage publish`), rather than publishing them
     */
    stage?: boolean;

    /**
     * The dist-tag of the packages of this group, npm uses `latest` when it isn't set
     */
    tag?: string;
}
