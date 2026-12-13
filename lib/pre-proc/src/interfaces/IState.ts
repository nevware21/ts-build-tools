/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { DefinedState, DirectiveType } from "../constants";

export interface IState {
    name: string;
    state: DefinedState;
    prefix: string;
    directive: DirectiveType;

    /**
     * `true` once a branch of the current `#if` / `#ifdef` / `#ifndef`, `#elif` and `#else` chain has
     * been included, so the remaining `#elif` and `#else` branches of the chain are excluded.
     */
    taken?: boolean;

    /**
     * The 1-based number of the line of the directive that started this state, when known.
     */
    line?: number;
}