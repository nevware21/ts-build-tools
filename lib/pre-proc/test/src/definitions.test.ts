/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { expect } from "@nevware21/tripwire";
import { addDefinitionGroups } from "../../src/definitions";
import { IPreProcFile } from "../../src/interfaces/IPreProc";

describe("addDefinitionGroups", () => {
    const config: IPreProcFile = {
        definitions: {
            debug: { DEBUG: true, LEVEL: 0 },
            test: { TEST: true, LEVEL: 2 },
            prod: { LEVEL: 3, DEBUG: false },
            empty: null
        }
    };

    it("adds the definitions of the groups, from an array or a comma-separated list", () => {
        let defs: { [key: string]: any } = {};
        expect(addDefinitionGroups(defs, config, [ "debug", "test" ])).to.deep.equal([]);
        expect(defs).to.deep.equal({ DEBUG: true, LEVEL: 2, TEST: true });

        defs = {};
        expect(addDefinitionGroups(defs, config, " test , debug,,")).to.deep.equal([]);
        expect(defs).to.deep.equal({ TEST: true, LEVEL: 2, DEBUG: true });
    });

    it("only sets a name that is not already set to a truthy value", () => {
        let defs: { [key: string]: any } = { DEBUG: "cmd", LEVEL: 0 };
        addDefinitionGroups(defs, config, "prod,test");
        expect(defs).to.deep.equal({ DEBUG: "cmd", LEVEL: 3, TEST: true });

        // When none of the values is truthy, the last one is used
        defs = {};
        addDefinitionGroups(defs, { definitions: { a: { X: 0 }, b: { X: "" }, c: { X: false } } }, "a,b,c");
        expect(defs).to.deep.equal({ X: false });
    });

    it("sets a name inherited from Object.prototype", () => {
        let defs: { [key: string]: any } = {};
        addDefinitionGroups(defs, { definitions: { a: { constructor: 1, toString: 2 } } }, "a");
        expect(defs.constructor).equals(1);
        expect(defs.toString).equals(2);
    });

    it("returns the names that are not definition groups, once each", () => {
        let defs: { [key: string]: any } = {};
        expect(addDefinitionGroups(defs, config, "debug,missing,toString,missing,empty,constructor")).to.deep.equal([ "missing", "toString", "constructor" ]);
        expect(defs).to.deep.equal({ DEBUG: true, LEVEL: 0 });

        expect(addDefinitionGroups(defs, {}, [ "debug" ])).to.deep.equal([ "debug" ]);
        expect(addDefinitionGroups(defs, null, "debug")).to.deep.equal([ "debug" ]);
        expect(addDefinitionGroups(defs, config, "")).to.deep.equal([]);
        expect(addDefinitionGroups(defs, config, null)).to.deep.equal([]);
        expect(addDefinitionGroups(defs, config, [])).to.deep.equal([]);
    });
});
