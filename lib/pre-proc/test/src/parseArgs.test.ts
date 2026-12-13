/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import { expect } from "@nevware21/tripwire";
import { parseArgs } from "../../src/parseArgs";
import { IPreProcArgs } from "../../src/interfaces/IPreArgs";

/**
 * Parses the arguments, returning the result and the messages written to console.error.
 */
function parse(args: string[]): { result: IPreProcArgs, errors: string[] } {
    const errors: string[] = [];
    const orgLog = console.log;
    const orgInfo = console.info;
    const orgError = console.error;
    console.log = () => { /* ignore */ };
    console.info = () => { /* ignore */ };
    console.error = (...values: any[]) => {
        errors.push(values.join(" "));
    };

    try {
        return { result: parseArgs("/cwd", args), errors };
    } finally {
        console.log = orgLog;
        console.info = orgInfo;
        console.error = orgError;
    }
}

describe("parseArgs", () => {
    it("uses ../pre-proc.json when no config file is passed", () => {
        const { result, errors } = parse([]);
        expect(errors).to.deep.equal([]);
        expect(result.cwd).equals("/cwd");
        expect(result.preProcDef).equals("../pre-proc.json");
        expect(result.cfgRepoRoot).equals(null);
        expect(result.definitionGroups).equals(null);
        expect(result.sourceGroup).equals(null);
        expect(result.restoreOnly).equals(false);
        expect(result.help).equals(undefined);
        expect(result.globalContext.defs).to.deep.equal({});
    });

    it("reads the definition groups (split at the commas) and the source group", () => {
        const { result } = parse([ "prod,debug", "src" ]);
        expect(result.definitionGroups).to.deep.equal([ "prod", "debug" ]);
        expect(result.sourceGroup).equals("src");
    });

    it("reads the switches, also -c and -r in lower case", () => {
        let { result } = parse([ "-C", "a.json", "-R", "../root", "-D", "DEBUG", "-D", "TEST", "-restore", "defs", "group" ]);
        expect(result.preProcDef).equals("a.json");
        expect(result.cfgRepoRoot).equals("../root");
        expect(result.globalContext.defs).to.deep.equal({ DEBUG: true, TEST: true });
        expect(result.restoreOnly).equals(true);
        expect(result.definitionGroups).to.deep.equal([ "defs" ]);
        expect(result.sourceGroup).equals("group");

        result = parse([ "-c", "b.json", "-r", "root" ]).result;
        expect(result.preProcDef).equals("b.json");
        expect(result.cfgRepoRoot).equals("root");
    });

    it("returns null for an unknown switch or a third argument", () => {
        let { result, errors } = parse([ "-x" ]);
        expect(result).equals(null);
        expect(errors).to.deep.equal([ "!!! Unknown switch [-x] detected" ]);

        // The switches are case-sensitive, except -c and -r
        ({ result, errors } = parse([ "-d", "DEBUG" ]));
        expect(result).equals(null);
        expect(errors).to.deep.equal([ "!!! Unknown switch [-d] detected" ]);

        ({ result, errors } = parse([ "defs", "group", "other" ]));
        expect(result).equals(null);
        expect(errors).to.deep.equal([ "!!! Invalid Argument [other] detected" ]);
    });

    it("returns null for a -D, -C or -R switch without its value", () => {
        [ "-D", "-C", "-c", "-R", "-r" ].forEach((theSwitch) => {
            // At the end (also after other arguments), or followed by another switch
            [
                [ theSwitch ], [ "defs", "-D", "DEBUG", theSwitch ], [ theSwitch, "-D", "DEBUG" ], [ theSwitch, "-C", "a.json" ], [ theSwitch, "-c", "a.json" ],
                [ theSwitch, "-R", "root" ], [ theSwitch, "-r", "root" ], [ theSwitch, "-restore" ], [ theSwitch, "-h" ], [ theSwitch, "--help" ]
            ].forEach((args) => {
                const { result, errors } = parse(args);
                expect(result, args.join(" ")).equals(null);
                expect(errors, args.join(" ")).to.deep.equal([ "!!! Missing the value of switch [" + theSwitch + "]" ]);
            });
        });

        // The value may start with "-" when it is not a switch, as before
        const { result, errors } = parse([ "-C", "-config.json", "-R", "-root" ]);
        expect(errors).to.deep.equal([]);
        expect(result.preProcDef).equals("-config.json");
        expect(result.cfgRepoRoot).equals("-root");
    });

    it("asks for the help for -h and --help, ignoring the arguments after it", () => {
        [ [ "-h" ], [ "--help" ], [ "defs", "-D", "DEBUG", "--help", "-x" ] ].forEach((args) => {
            const { result, errors } = parse(args);
            expect(errors, args.join(" ")).to.deep.equal([]);
            expect(result.help, args.join(" ")).equals(true);
        });
    });

    it("returns null when no arguments are passed (rather than throwing)", () => {
        [ null, undefined ].forEach((args) => {
            const { result, errors } = parse(args);
            expect(result).equals(null);
            expect(errors).to.deep.equal([ "!!! Invalid arguments -- " + args ]);
        });
    });
});
