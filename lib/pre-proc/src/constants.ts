/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * Whether the lines of a block (an `IState`) are included.
 */
export enum DefinedState {
    /**
     * Not in a block, or (for the state of a line) not in an excluded block, so the lines are
     * included
     */
    NotSet = 0,

    /**
     * The lines of the block are included, unless an enclosing block is excluded
     */
    Defined = 1,

    /**
     * The lines are excluded (commented out)
     */
    NotDefined = 2
}

/**
 * The directive that started a block (an `IState`), or its current branch (`#elif` or `#else`).
 */
export enum DirectiveType {
    /**
     * Not in a block, or (for the state of a line) not in an excluded block
     */
    NotSet = 0,

    /**
     * `#ifdef`
     */
    IfDef = 1,

    /**
     * `#ifndef`
     */
    IfNDef = 2,

    /**
     * `#endif`: never used, as an `#endif` closes the block (it does not start a branch)
     */
    EndIf = 3,

    /**
     * `#if`
     */
    If = 4,

    /**
     * `#else`
     */
    Else = 5,

    /**
     * `#elif`
     */
    Elif = 6
}