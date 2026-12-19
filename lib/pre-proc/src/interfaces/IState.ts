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
     * been included, so the remaining `#elif` and `#else` branches of the chain are excluded (except in the
     * chain of a misspelled `#if`, `#ifdef` or `#ifndef`, see `unknown`, whose branches follow the
     * enclosing block).
     */
    taken?: boolean;

    /**
     * `true` for the block of a misspelled `#if`, `#ifdef` or `#ifndef` (such as `#ifdef!DEBUG` or
     * `#ifdefDEBUG`) and its `#elif` and `#else` branches: as its condition is not known, its lines are
     * included or excluded as those of the enclosing block are.
     */
    unknown?: boolean;

    /**
     * The 1-based number of the line of the directive that started this state, when known.
     */
    line?: number;
}