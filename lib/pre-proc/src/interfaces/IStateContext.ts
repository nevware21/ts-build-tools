/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2023 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

/**
 * The context passed to `convertFile`: the definitions to apply.
 */
export interface IStateContext {
    /**
     * The defined names and their values. `#ifdef` and `#ifndef` only check whether a name is
     * defined (whatever its value, even `false` or an empty string), while an `#if` or `#elif`
     * expression uses the values. `convertFile` does not change them: it uses a copy (of the
     * object's own enumerable properties, also when it is not a plain object, such as
     * `process.env`), so a `#define` or `#undef` only applies to the rest of the lines passed to it.
     */
    defs: { [key: string]: any };
}
