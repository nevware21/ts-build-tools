/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as vm from "vm";
import { expect } from "@nevware21/tripwire";
import { convertFile, IPreProcError } from "../../src/convertFile";
import { isDirective, parseDirective } from "../../src/directive";
import { getLines, LineEnding } from "../../src/getLines";
import { isCommentedOut, undefSrc } from "../../src/undef";
import { evaluateIf } from "../../src/evaluateIf";

const EOL: { [key: number]: string } = {
    [LineEnding.None]: "",
    [LineEnding.Unix]: "\n",
    [LineEnding.Mac]: "\r",
    [LineEnding.Win]: "\r\n"
};

/**
 * Runs the source through ts-preproc (comment-out mode) and returns the resulting text.
 */
function preProc(src: string, defs: { [key: string]: any } = {}): string {
    let lines = getLines(src);
    convertFile({ defs: defs }, lines);

    return lines.map((line) => line.value + EOL[line.ending]).join("");
}

/**
 * Runs the source through ts-preproc (comment-out mode) and returns the resulting text and the
 * reported problems, as "line: message".
 */
function preProcReport(src: string, defs: { [key: string]: any } = {}): { result: string, problems: string[] } {
    let problems: string[] = [];
    let lines = getLines(src);
    convertFile({ defs: defs }, lines, (message, line) => {
        problems.push(line + ": " + message);
    });

    return {
        result: lines.map((line) => line.value + EOL[line.ending]).join(""),
        problems
    };
}

/**
 * Runs the source through ts-preproc and returns the error it throws.
 */
function preProcError(src: string, defs: { [key: string]: any } = {}): IPreProcError {
    try {
        preProcReport(src, defs);
    } catch (e) {
        return e;
    }

    throw new Error("No error was thrown for: " + JSON.stringify(src));
}

/**
 * Captures any console.error output while running the callback.
 */
function captureErrors(cb: () => void): string[] {
    let errors: string[] = [];
    let orgError = console.error;
    console.error = (...args: any[]) => {
        errors.push(args.join(" "));
    };

    try {
        cb();
    } finally {
        console.error = orgError;
    }

    return errors;
}

describe("convertFile - ifdef / ifndef", () => {
    const src =
        "a();\n" +
        "//#ifdef DEBUG\n" +
        "debug();\n" +
        "//#endif\n" +
        "b();\n";

    it("keeps an #ifdef block when the name is defined", () => {
        expect(preProc(src, { DEBUG: true })).equals(src);
    });

    it("keeps an #ifdef block when the name is defined with a falsy value", () => {
        expect(preProc(src, { DEBUG: false })).equals(src);
    });

    it("comments out an #ifdef block when the name is not defined", () => {
        expect(preProc(src)).equals(
            "a();\n" +
            "//#ifdef DEBUG\n" +
            "//#:(!DEBUG) debug();\n" +
            "//#endif\n" +
            "b();\n");
    });

    it("comments out an #ifndef block when the name is defined", () => {
        expect(preProc("//#ifndef PROD\ndev();\n//#endif\n", { PROD: true })).equals(
            "//#ifndef PROD\n//#:(!PROD) dev();\n//#endif\n");
    });

    it("keeps an #ifndef block when the name is not defined", () => {
        const code = "//#ifndef PROD\ndev();\n//#endif\n";
        expect(preProc(code)).equals(code);
    });

    it("includes the #else or #elif of an #ifndef only when its block is excluded", () => {
        const code = "//#ifndef X\na();\n//#else\nb();\n//#endif\n";
        expect(preProc(code, { X: true })).equals("//#ifndef X\n//#:(!X) a();\n//#else\nb();\n//#endif\n");
        expect(preProc(code)).equals("//#ifndef X\na();\n//#else\n//#:(!X) b();\n//#endif\n");

        const elif = "//#ifndef X\na();\n//#elif Y\nb();\n//#endif\n";
        expect(preProc(elif, { X: true, Y: true })).equals("//#ifndef X\n//#:(!X) a();\n//#elif Y\nb();\n//#endif\n");
        expect(preProc(elif, { Y: true })).equals("//#ifndef X\na();\n//#elif Y\n//#:(!{Y}) b();\n//#endif\n");
    });

    it("ignores a // comment after the name", () => {
        const code =
            "//#ifdef A // only when A is set\n" +
            "a();\n" +
            "//#endif\n" +
            "//#ifndef(A) // only when A is not set\n" +
            "notA();\n" +
            "//#endif\n" +
            "//#undef A // remove A\n" +
            "//#ifdef A\n" +
            "a2();\n" +
            "//#endif\n";

        const { result, problems } = preProcReport(code, { A: true });
        expect(problems).to.deep.equal([]);
        expect(result).equals(
            "//#ifdef A // only when A is set\n" +
            "a();\n" +
            "//#endif\n" +
            "//#ifndef(A) // only when A is not set\n" +
            "//#:(!A) notA();\n" +
            "//#endif\n" +
            "//#undef A // remove A\n" +
            "//#ifdef A\n" +
            "//#:(!A) a2();\n" +
            "//#endif\n");
    });

    it("ignores a // comment without a space before it, and nested parentheses", () => {
        const code = "//#ifdef A// only A\na();\n//#endif\n//#ifdef((A))\na2();\n//#endif\n";
        const { result, problems } = preProcReport(code, { A: true });
        expect(problems).to.deep.equal([]);
        expect(result).equals(code);
        expect(preProc(code)).equals("//#ifdef A// only A\n//#:(!A) a();\n//#endif\n//#ifdef((A))\n//#:(!A) a2();\n//#endif\n");
    });

    it("reports a name that is empty or contains spaces", () => {
        const { problems } = preProcReport("//#ifdef A B\na();\n//#endif\n//#ifndef // no name\nb();\n//#endif\n//#undef C D\n");
        expect(problems).to.deep.equal([
            "1: Invalid name [A B] for #ifdef",
            "4: Invalid name [// no name] for #ifndef",
            "7: Invalid name [C D] for #undef"
        ]);
    });

    it("reports a name that contains a : (such as the #ifdef DEBUG:why form of the 0.1.5 README), unlike 0.1.5, and still uses it, as 0.1.5 did", () => {
        const code =
            "//#ifdef DEBUG:why\n" +
            "a();\n" +
            "//#endif\n" +
            "//#ifndef DEBUG:why\n" +
            "b();\n" +
            "//#endif\n" +
            "//#define X:y\n" +
            "//#ifdef (X:y)\n" +
            "c();\n" +
            "//#endif\n" +
            "//#undef DEBUG:why\n" +
            "//#ifdef DEBUG\n" +
            "d();\n" +
            "//#endif\n" +
            "//#define V a:b\n" +
            "//#if V === \"a:b\" ? true : false\n" +
            "e();\n" +
            "//#endif\n";

        // DEBUG:why is not defined, X:y is, and #undef DEBUG:why does not remove DEBUG; a : in a value or an
        // expression is not reported
        const { result, problems } = preProcReport(code, { DEBUG: true });
        expect(result).equals(code.replace("a();", "//#:(!DEBUG:why) a();"));
        expect(problems).to.deep.equal([
            "1: Invalid name [DEBUG:why] for #ifdef",
            "4: Invalid name [DEBUG:why] for #ifndef",
            "7: Invalid name [X:y] for #define",
            "8: Invalid name [(X:y)] for #ifdef",
            "11: Invalid name [DEBUG:why] for #undef"
        ]);
        expect(undefSrc(result)).equals(code);

        // Also reported inside an excluded block
        expect(preProcReport("//#ifdef A\n//#define X:y\n//#undef X:y\n//#endif\n").problems).to.deep.equal([
            "2: Invalid name [X:y] for #define",
            "3: Invalid name [X:y] for #undef"
        ]);

        // A : only in the // comment after the name is not part of the name, so it is not reported
        expect(preProcReport("//#ifdef DEBUG // TODO: x\n//#endif\n//#ifndef(Y)// c:d\n//#endif\n//#undef DEBUG // note: y\n//#define X // a:b\n").problems).to.deep.equal([]);

        // As an #if expression, it is not valid JavaScript
        const err = preProcError("//#if DEBUG:why\na();\n//#endif\n", { DEBUG: true });
        expect(err.message).contains("Invalid #if expression [DEBUG:why]");
        expect(err.line).equals(1);
    });

    it("reports a directive without a name as an empty name, and still opens the block", () => {
        const { result, problems } = preProcReport("//#ifdef\na();\n//#endif\n//#ifndef\nb();\n//#endif\n//#undef\n");
        expect(result).equals("//#ifdef\n//#:(!) a();\n//#endif\n//#ifndef\nb();\n//#endif\n//#undef\n");
        expect(problems).to.deep.equal([
            "1: Invalid name [] for #ifdef",
            "4: Invalid name [] for #ifndef",
            "7: Invalid name [] for #undef"
        ]);
    });

    it("reports a name in parentheses that is empty, and an unclosed parenthesis, which is part of the name", () => {
        const { result, problems } = preProcReport("//#ifdef ()\na();\n//#endif\n//#ifdef (A\nb();\n//#endif\n", { A: true });
        expect(result).equals("//#ifdef ()\n//#:(!) a();\n//#endif\n//#ifdef (A\n//#:(![A) b();\n//#endif\n");
        expect(problems).to.deep.equal([
            "1: Invalid name [()] for #ifdef",
            "4: Invalid name [(A] for #ifdef"
        ]);
    });

    it("only removes the parentheses that enclose the whole name, and reports the other ones", () => {
        const { result, problems } = preProcReport(
            "//#ifdef (A)(B)\na();\n//#endif\n//#ifndef ((A)\nb();\n//#endif\n//#ifdef ( (A) )\nc();\n//#endif\n//#undef (A)(B)\n", { A: true });
        expect(result).equals(
            "//#ifdef (A)(B)\n//#:(![A][B]) a();\n//#endif\n//#ifndef ((A)\nb();\n//#endif\n//#ifdef ( (A) )\nc();\n//#endif\n//#undef (A)(B)\n");
        expect(problems).to.deep.equal([
            "1: Invalid name [(A)(B)] for #ifdef",
            "4: Invalid name [((A)] for #ifndef",
            "10: Invalid name [(A)(B)] for #undef"
        ]);
    });

    it("removes the parentheses and whitespace around a name, also when they are deeply nested", () => {
        // Including the Unicode whitespace that String.prototype.trim removes
        const { result, problems } = preProcReport("//#ifdef (\t( \u00a0A\u3000) )\na();\n//#endif\n//#ifdef )(A)\nb();\n//#endif\n//#ifdef ( ) A\nc();\n//#endif\n", { A: true });
        expect(result).equals("//#ifdef (\t( \u00a0A\u3000) )\na();\n//#endif\n//#ifdef )(A)\n//#:(!][A]) b();\n//#endif\n//#ifdef ( ) A\n//#:(![ ] A) c();\n//#endif\n");
        expect(problems).to.deep.equal([
            "4: Invalid name [)(A)] for #ifdef",
            "7: Invalid name [( ) A] for #ifdef"
        ]);

        // In a time in proportion to the length of the name
        const depth = 200000;
        const start = Date.now();
        const deep = preProcReport("//#ifdef " + "( ".repeat(depth) + "A" + " )".repeat(depth) + "\na();\n//#endif\n", { A: true });
        expect(Date.now() - start).is.lessThan(5000);
        expect(deep.problems).to.deep.equal([]);
        expect(deep.result).contains("\na();\n");
    });

    it("ends the keyword at a // comment without a space before it, opening a block for an empty name", () => {
        // An #ifdef or #ifndef with an empty name (reported as an invalid name), rather than a misspelled one
        // (reported as an unknown directive)
        const { result, problems } = preProcReport(
            "//#ifdef NOPE\n//#ifdef// TODO\na();\n//#endif\nb();\n//#endif\nc();\n//#ifndef//\nd();\n//#endif\n");
        expect(result).equals(
            "//#ifdef NOPE\n//#ifdef// TODO\n//#:(!NOPE) a();\n//#endif\n//#:(!NOPE) b();\n//#endif\nc();\n//#ifndef//\nd();\n//#endif\n");
        expect(problems).to.deep.equal([
            "2: Invalid name [// TODO] for #ifdef",
            "8: Invalid name [//] for #ifndef"
        ]);
    });

    it("does not treat the names inherited from Object.prototype as defined", () => {
        expect(preProc("//#ifdef toString\na();\n//#endif\n//#ifndef constructor\nb();\n//#endif\n")).equals(
            "//#ifdef toString\n//#:(!toString) a();\n//#endif\n//#ifndef constructor\nb();\n//#endif\n");
    });

    it("reports an invalid #undef name inside an excluded block", () => {
        expect(preProcReport("//#ifdef A\n//#undef C D\n//#ifdef E F\n//#endif\n//#endif\n").problems).to.deep.equal([
            "2: Invalid name [C D] for #undef",
            "3: Invalid name [E F] for #ifdef"
        ]);
    });

    it("supports the parenthesised #ifdef(NAME) and #ifndef(NAME) forms", () => {
        const code =
            "//#ifdef(DEBUG)\n" +
            "debug();\n" +
            "//#endif\n" +
            "//#ifndef(DEBUG)\n" +
            "release();\n" +
            "//#endif\n" +
            "// #ifdef (DEBUG)\n" +
            "debug2();\n" +
            "// #endif\n";

        expect(preProc(code, { DEBUG: true })).equals(
            "//#ifdef(DEBUG)\n" +
            "debug();\n" +
            "//#endif\n" +
            "//#ifndef(DEBUG)\n" +
            "//#:(!DEBUG) release();\n" +
            "//#endif\n" +
            "// #ifdef (DEBUG)\n" +
            "debug2();\n" +
            "// #endif\n");

        expect(preProc(code)).equals(
            "//#ifdef(DEBUG)\n" +
            "//#:(!DEBUG) debug();\n" +
            "//#endif\n" +
            "//#ifndef(DEBUG)\n" +
            "release();\n" +
            "//#endif\n" +
            "// #ifdef (DEBUG)\n" +
            "//#:(!DEBUG) debug2();\n" +
            "// #endif\n");
    });

    it("supports a space between // and # and between # and the directive", () => {
        const code = "// #ifdef DEBUG\ndebug();\n// #endif\n//# ifdef DEBUG\ndebug2();\n//# endif\n";
        expect(preProc(code)).equals(
            "// #ifdef DEBUG\n//#:(!DEBUG) debug();\n// #endif\n//# ifdef DEBUG\n//#:(!DEBUG) debug2();\n//# endif\n");
    });

    it("keeps the indentation of the directive when commenting out lines", () => {
        const code =
            "function f() {\n" +
            "    //#ifdef DEBUG\n" +
            "    debug();\n" +
            "        nested();\n" +
            "\n" +
            "    //#endif\n" +
            "}\n";

        expect(preProc(code)).equals(
            "function f() {\n" +
            "    //#ifdef DEBUG\n" +
            "    //#:(!DEBUG) debug();\n" +
            "    //#:(!DEBUG)     nested();\n" +
            "//#:(!DEBUG) \n" +
            "    //#endif\n" +
            "}\n");
    });

    it("restores the indentation of the commented out lines", () => {
        const code =
            "function f() {\n" +
            "    //#ifdef DEBUG\n" +
            "    debug();\n" +
            "        nested();\n" +
            "  less();\n" +
            "\tdebugTab();\n" +
            "\n" +
            "    //#endif\n" +
            "}\n";

        const processed = preProc(code);
        expect(processed).equals(
            "function f() {\n" +
            "    //#ifdef DEBUG\n" +
            "    //#:(!DEBUG) debug();\n" +
            "    //#:(!DEBUG)     nested();\n" +
            "  //#:(!DEBUG) less();\n" +
            "\t//#:(!DEBUG) debugTab();\n" +
            "//#:(!DEBUG) \n" +
            "    //#endif\n" +
            "}\n");
        expect(undefSrc(processed)).equals(code);
        expect(preProc(undefSrc(processed), { DEBUG: true })).equals(code);
    });
});

describe("convertFile - if / elif / else", () => {
    const chain =
        "//#if A\n" +
        "a();\n" +
        "//#elif B\n" +
        "b();\n" +
        "//#else\n" +
        "c();\n" +
        "//#endif\n";

    function included(defs: { [key: string]: any }): string[] {
        return preProc(chain, defs).split("\n").filter((line) => /^[abc]\(\);$/.test(line));
    }

    it("includes only the first branch whose condition is true", () => {
        expect(included({ A: true, B: true })).to.deep.equal([ "a();" ]);
        expect(included({ A: true, B: false })).to.deep.equal([ "a();" ]);
        expect(included({ A: false, B: true })).to.deep.equal([ "b();" ]);
        expect(included({ A: false, B: false })).to.deep.equal([ "c();" ]);
        expect(included({})).to.deep.equal([ "c();" ]);
    });

    it("comments out the other branches", () => {
        expect(preProc(chain, { A: true, B: true })).equals(
            "//#if A\n" +
            "a();\n" +
            "//#elif B\n" +
            "//#:(!{B}) b();\n" +
            "//#else\n" +
            "//#:(!!{B}) c();\n" +
            "//#endif\n");
    });

    it("supports several #elif branches", () => {
        const code =
            "//#if V === 1\n" +
            "one();\n" +
            "//#elif V === 2\n" +
            "two();\n" +
            "//#elif V >= 2\n" +
            "many();\n" +
            "//#endif\n";

        expect(preProc(code, { V: 2 }).split("\n").filter((line) => line.indexOf("//") !== 0)).to.deep.equal([ "two();", "" ]);
        expect(preProc(code, { V: 3 }).split("\n").filter((line) => line.indexOf("//") !== 0)).to.deep.equal([ "many();", "" ]);
        expect(preProc(code, { V: 0 }).split("\n").filter((line) => line.indexOf("//") !== 0)).to.deep.equal([ "" ]);
    });

    it("supports #elif after #ifdef", () => {
        const code = "//#ifdef A\na();\n//#elif B\nb();\n//#endif\n";
        expect(preProc(code, { A: true, B: true })).equals("//#ifdef A\na();\n//#elif B\n//#:(!{B}) b();\n//#endif\n");
        expect(preProc(code, { B: true })).equals("//#ifdef A\n//#:(!A) a();\n//#elif B\nb();\n//#endif\n");
    });

    it("evaluates #if expressions", () => {
        const code = "//#if ES_VERSION < 2015\npoly();\n//#endif\n";
        expect(preProc(code, { ES_VERSION: 5 })).equals(code);
        expect(preProc(code, { ES_VERSION: 2015 })).equals("//#if ES_VERSION < 2015\n//#:(!{ES_VERSION < 2015}) poly();\n//#endif\n");
    });

    it("applies an #else after a nested block to the outer block", () => {
        const code =
            "//#ifdef A\n" +
            "a();\n" +
            "//#ifdef B\n" +
            "b();\n" +
            "//#else\n" +
            "notB();\n" +
            "//#endif\n" +
            "//#else\n" +
            "notA();\n" +
            "//#endif\n";

        expect(preProc(code, { A: true })).equals(
            "//#ifdef A\n" +
            "a();\n" +
            "//#ifdef B\n" +
            "//#:(!B) b();\n" +
            "//#else\n" +
            "notB();\n" +
            "//#endif\n" +
            "//#else\n" +
            "//#:(!A) notA();\n" +
            "//#endif\n");

        expect(preProc(code, { B: true })).equals(
            "//#ifdef A\n" +
            "//#:(!A) a();\n" +
            "//#ifdef B\n" +
            "//#:(!A) b();\n" +
            "//#else\n" +
            "//#:(!A) notB();\n" +
            "//#endif\n" +
            "//#else\n" +
            "notA();\n" +
            "//#endif\n");
    });
});

describe("convertFile - define / undef", () => {
    it("defines a name for the rest of the file", () => {
        const code = "//#define FLAG\n//#ifdef FLAG\nflag();\n//#endif\n";
        expect(preProc(code)).equals(code);
    });

    it("defines a name with a value that contains spaces, after any whitespace", () => {
        const code = "//#define  A  x  y \n//#define B\t\t1\n//#if A === \"x  y\" && B === \"1\"\na();\n//#endif\n";
        expect(preProcReport(code)).to.deep.equal({ result: code, problems: [] });
    });

    it("supports the parenthesised #undef(NAME) form", () => {
        const code = "//#undef(A)\n//#ifdef A\na();\n//#endif\n//#undef (B)\n//#ifdef B\nb();\n//#endif\n";
        expect(preProcReport(code, { A: 1, B: 1 })).to.deep.equal({
            result: "//#undef(A)\n//#ifdef A\n//#:(!A) a();\n//#endif\n//#undef (B)\n//#ifdef B\n//#:(!B) b();\n//#endif\n",
            problems: []
        });
    });

    it("defines a name with a value", () => {
        const code = "//#define LEVEL 3\n//#if LEVEL == 3\nthree();\n//#endif\n";
        expect(preProc(code)).equals(code);
    });

    it("ends the value at a // comment that follows whitespace, keeping a // inside the value", () => {
        const code =
            "//#define LEVEL 2 // the level\n" +
            "//#define FLAG // a flag\n" +
            "//#define URL http://host/a//b\t// the url\n" +
            "//#define PATH a //b\n" +
            "//#if LEVEL === \"2\" && FLAG === true && URL === \"http://host/a//b\" && PATH === \"a\"\n" +
            "a();\n" +
            "//#endif\n";
        expect(preProcReport(code)).to.deep.equal({ result: code, problems: [] });
    });

    it("reports a #define or #undef directly followed by a // comment as one without a name", () => {
        const { result, problems } = preProcReport("//#define// x\n//#undef// y\n//#ifdef A\na();\n//#endif\n", { A: true });
        expect(result).equals("//#define// x\n//#undef// y\n//#ifdef A\na();\n//#endif\n");
        expect(problems).to.deep.equal([
            "1: Invalid name [// x] for #define",
            "2: Invalid name [// y] for #undef"
        ]);
    });

    it("reports a #define without a name, also inside an excluded block", () => {
        const { result, problems } = preProcReport("//#define // comment\n//#ifdef A\n//#define //\n//#define\n//#endif\n//#define\t\n//#if \"//\" in this || \"\" in this\nb();\n//#endif\n");
        expect(problems).to.deep.equal([
            "1: Invalid name [// comment] for #define",
            "3: Invalid name [//] for #define",
            "4: Invalid name [] for #define",
            "6: Invalid name [] for #define"
        ]);

        // Nothing was defined (earlier versions defined "//")
        expect(result).contains("//#:(!{\"//\" in this || \"\" in this}) b();");
    });

    it("defines a name in parentheses, or followed by a // comment, as #ifdef checks it", () => {
        const code =
            "//#define(A)\n" +
            "//#define (B) 2\n" +
            "//#define C// c\n" +
            "//#define ((D))\n" +
            "//#if A === true && B === \"2\" && C === true && D === true && Object.keys(this).length === 4\n" +
            "a();\n" +
            "//#endif\n" +
            "//#ifdef (B)\n" +
            "b();\n" +
            "//#endif\n" +
            "//#ifdef C// c\n" +
            "c();\n" +
            "//#endif\n" +
            "//#undef (A)\n" +
            "//#ifndef A\n" +
            "d();\n" +
            "//#endif\n";
        expect(preProcReport(code)).to.deep.equal({ result: code, problems: [] });
    });

    it("reports a #define name that contains parentheses, and defines nothing", () => {
        const { result, problems } = preProcReport(
            "//#define NAME(arg) 1\n//#define ( X )\n//#define (Y\n//#ifdef Z\n//#define Z(a)\n//#endif\n//#if Object.keys(this).length\na();\n//#endif\n");
        expect(problems).to.deep.equal([
            "1: Invalid name [NAME(arg) 1] for #define",
            "2: Invalid name [( X )] for #define",
            "3: Invalid name [(Y] for #define",
            "5: Invalid name [Z(a)] for #define"
        ]);
        expect(result).contains("//#:(!{Object.keys[this].length}) a();");
    });

    it("removes a name with #undef", () => {
        expect(preProc("//#undef DEBUG\n//#ifdef DEBUG\ndebug();\n//#endif\n", { DEBUG: true })).equals(
            "//#undef DEBUG\n//#ifdef DEBUG\n//#:(!DEBUG) debug();\n//#endif\n");
    });

    it("ignores #define and #undef inside an excluded block, including nested included blocks", () => {
        const code =
            "//#ifdef OUTER\n" +
            "//#define A\n" +
            "//#ifndef INNER\n" +
            "//#define B\n" +
            "//#undef KEEP\n" +
            "//#endif\n" +
            "//#endif\n" +
            "//#ifdef A\n" +
            "a();\n" +
            "//#endif\n" +
            "//#ifdef B\n" +
            "b();\n" +
            "//#endif\n" +
            "//#ifdef KEEP\n" +
            "keep();\n" +
            "//#endif\n";

        const result = preProc(code, { KEEP: true }).split("\n").filter((line) => line.indexOf("//") !== 0);
        expect(result).to.deep.equal([ "keep();", "" ]);
    });

    it("does not change the definitions passed in", () => {
        const defs: { [key: string]: any } = { DEBUG: true };
        preProc("//#define FLAG\n//#undef DEBUG\n", defs);
        expect(defs).to.deep.equal({ DEBUG: true });
    });

    it("does not change the definitions passed in when they are not a plain object, such as process.env", () => {
        const code = "//#define FLAG 1\n//#undef DEBUG\n//#if FLAG == 1 && !DEBUG && \"LEVEL\" in this\na();\n//#endif\n";

        // An object with a prototype that is not Object.prototype, and one without a prototype
        class Defs {
            public DEBUG = true;
            public LEVEL = 2;
            public method() {
                return true;
            }
        }
        const instance = new Defs();
        const noProto = Object.create(null);
        noProto.DEBUG = true;
        noProto.LEVEL = 2;
        [ instance, noProto ].forEach((defs) => {
            expect(preProcReport(code, defs)).to.deep.equal({ result: code, problems: [] });
            expect(Object.keys(defs).sort()).to.deep.equal([ "DEBUG", "LEVEL" ]);
            expect(defs.DEBUG).equals(true);
            expect(defs.FLAG).equals(undefined);
        });

        // Only its own (enumerable) properties are definitions
        expect(preProc("//#ifdef method\na();\n//#endif\n", instance)).equals("//#ifdef method\n//#:(!method) a();\n//#endif\n");

        // process.env, whose changes would also apply to the child processes
        const env = process.env;
        env.TS_PREPROC_TEST_DEBUG = "1";
        try {
            const envCode = "//#define TS_PREPROC_TEST_FLAG 1\n//#undef TS_PREPROC_TEST_DEBUG\n//#ifndef TS_PREPROC_TEST_DEBUG\na();\n//#endif\n";
            expect(preProc(envCode, env)).equals(envCode);
            expect(env.TS_PREPROC_TEST_DEBUG).equals("1");
            expect(env.TS_PREPROC_TEST_FLAG).equals(undefined);
        } finally {
            delete env.TS_PREPROC_TEST_DEBUG;
            delete env.TS_PREPROC_TEST_FLAG;
        }
    });
});

describe("convertFile - non directive comments", () => {
    it("does not treat other //# comments as directives", () => {
        const code =
            "// #region Helpers\n" +
            "a();\n" +
            "// #endregion\n" +
            "//#region other\n" +
            "//# sourceMappingURL=file.js.map\n" +
            "//# sourceURL=file.js\n" +
            "//# debugId=4f8e1a52-2b6c-4a0e-9d3f-1c2b3a4d5e6f\n" +
            "//# allFunctionsCalledOnLoad\n" +
            "//#__NO_SIDE_EFFECTS__\n" +
            "// #__PURE__\n" +
            "    // #__INLINE__ a note\n" +
            "// a # in a comment\n" +
            "//#1 numbered\n";

        let result: string;
        const errors = captureErrors(() => {
            result = preProc(code);
        });

        expect(result).equals(code);
        expect(errors).to.deep.equal([]);
    });

    it("comments out other //# comments inside an excluded block", () => {
        expect(preProc("//#ifdef DEBUG\n// #region debug\ndebug();\n// #endregion\n//#endif\n")).equals(
            "//#ifdef DEBUG\n//#:(%!DEBUG) // %23region debug\n//#:(!DEBUG) debug();\n//#:(%!DEBUG) // %23endregion\n//#endif\n");
    });

    it("reports unsupported directives", () => {
        // A bare #if or #elif is an invalid expression (see "convertFile - #if expressions")
        // (and so is one followed by a character such as "!" or ";", but not by one that can be part of a
        // name, such as "$" or "é", or by ":"), and a bare #define has no name. A misspelled #if, #ifdef or
        // #ifndef still starts a block, which an #endif followed by other text ends (line 7 ends the block of
        // line 4, while those of lines 12 and 13 are not closed, and line 15 does not start one)
        expect(preProcReport("//#if A\n//#endif\n//#undef(A)\n//#ifdef-A\n//#define!A\n//#undef;A\n//#endif A\n//#else-\n//#iff A\n//#elifA\n//#if_A\n//#if$A\n//#ifé\n//#elifµ\n//#if:A\n", { A: true }).problems).to.deep.equal([
            "4: Unknown/Unsupported directive [ifdef-A]",
            "5: Unknown/Unsupported directive [define!A]",
            "6: Unknown/Unsupported directive [undef;A]",
            "7: Unknown/Unsupported directive [endif A]",
            "8: Unknown/Unsupported directive [else-]",
            "9: Unknown/Unsupported directive [iff A]",
            "10: Unknown/Unsupported directive [elifA]",
            "11: Unknown/Unsupported directive [if_A]",
            "12: Unknown/Unsupported directive [if$A]",
            "13: Unknown/Unsupported directive [ifé]",
            "14: Unknown/Unsupported directive [elifµ]",
            "15: Unknown/Unsupported directive [if:A]",
            "12: #if is not closed by an #endif",
            "13: #if is not closed by an #endif"
        ]);
    });

    it("includes or excludes the block of a misspelled #if, #ifdef or #ifndef with the enclosing block, so its #endif does not end the enclosing block", () => {
        const code =
            "//#ifdef DEBUG\n" +
            "//#ifdef!TRACE\n" +
            "trace();\n" +
            "//#else\n" +
            "noTrace();\n" +
            "//#endif\n" +
            "//#ifdefTRACE\n" +
            "trace2();\n" +
            "//#endif\n" +
            "debugOnly();\n" +
            "//#endif\n" +
            "//#ifndef-A\n" +
            "a();\n" +
            "//#else\n" +
            "notA();\n" +
            "//#endif\n" +
            "//#if$X\n" +
            "x();\n" +
            "//#elif false\n" +
            "y();\n" +
            "//#endif\n" +
            "always();\n";

        // DEBUG is not defined: the misspelled blocks inside its block are excluded with it, and the others are
        // included
        const { result, problems } = preProcReport(code);
        expect(result).equals(
            "//#ifdef DEBUG\n" +
            "//#ifdef!TRACE\n" +
            "//#:(!DEBUG) trace();\n" +
            "//#else\n" +
            "//#:(!DEBUG) noTrace();\n" +
            "//#endif\n" +
            "//#ifdefTRACE\n" +
            "//#:(!DEBUG) trace2();\n" +
            "//#endif\n" +
            "//#:(!DEBUG) debugOnly();\n" +
            "//#endif\n" +
            "//#ifndef-A\n" +
            "a();\n" +
            "//#else\n" +
            "notA();\n" +
            "//#endif\n" +
            "//#if$X\n" +
            "x();\n" +
            "//#elif false\n" +
            "y();\n" +
            "//#endif\n" +
            "always();\n");
        expect(problems).to.deep.equal([
            "2: Unknown/Unsupported directive [ifdef!TRACE]",
            "7: Unknown/Unsupported directive [ifdefTRACE]",
            "12: Unknown/Unsupported directive [ifndef-A]",
            "17: Unknown/Unsupported directive [if$X]"
        ]);

        // And the lines are restored
        expect(undefSrc(result)).equals(code);

        // DEBUG is defined: every line is included
        expect(preProcReport(code, { DEBUG: true }).result).equals(code);
    });

    it("ignores the //#<Directive>:<Comment> form of the 0.1.5 README, as 0.1.5 did, also inside another block", () => {
        const code =
            "//#ifdef:debug only\n" +
            "log();\n" +
            "//#endif:debug only\n" +
            "//#if:why DEBUG\n" +
            "a();\n" +
            "//#elif:other\n" +
            "b();\n" +
            "//#else:otherwise\n" +
            "c();\n" +
            "//#endif:done\n" +
            "//#ifdef DEBUG\n" +
            "//#ifndef:not traced\n" +
            "d();\n" +
            "//#endif:not traced\n" +
            "debugOnly();\n" +
            "//#endif\n" +
            "always();\n";

        const { result, problems } = preProcReport(code);
        expect(result).equals(code.replace("d();", "//#:(!DEBUG) d();").replace("debugOnly();", "//#:(!DEBUG) debugOnly();"));
        expect(problems).to.deep.equal([
            "1: Unknown/Unsupported directive [ifdef:debug only]",
            "3: Unknown/Unsupported directive [endif:debug only]",
            "4: Unknown/Unsupported directive [if:why DEBUG]",
            "6: Unknown/Unsupported directive [elif:other]",
            "8: Unknown/Unsupported directive [else:otherwise]",
            "10: Unknown/Unsupported directive [endif:done]",
            "12: Unknown/Unsupported directive [ifndef:not traced]",
            "14: Unknown/Unsupported directive [endif:not traced]"
        ]);

        expect(preProcReport(code, { DEBUG: true }).result).equals(code);

        // As the #ifdef:<comment> and #if:<comment> lines do not start a block, the #else and #endif after them
        // are those of the enclosing block, also when they are not followed by an #endif:<comment>
        const enclosingCode =
            "//#ifdef DEBUG\n" +
            "//#ifdef:x\n" +
            "a();\n" +
            "//#else\n" +
            "b();\n" +
            "//#endif:x\n" +
            "//#endif\n" +
            "//#ifdef A\n" +
            "//#if:why A\n" +
            "x();\n" +
            "//#else\n" +
            "y();\n" +
            "//#endif\n" +
            "after();\n";

        const enclosing = preProcReport(enclosingCode);
        expect(enclosing.result).equals(enclosingCode.replace("a();", "//#:(!DEBUG) a();").replace("x();", "//#:(!A) x();"));
        expect(enclosing.problems).to.deep.equal([
            "2: Unknown/Unsupported directive [ifdef:x]",
            "6: Unknown/Unsupported directive [endif:x]",
            "9: Unknown/Unsupported directive [if:why A]"
        ]);
        expect(undefSrc(enclosing.result)).equals(enclosingCode);

        expect(preProcReport(enclosingCode, { DEBUG: true, A: true }).result).equals(enclosingCode.replace("b();", "//#:(!DEBUG) b();").replace("y();", "//#:(!A) y();"));
    });

    it("reports a misspelled #if, #ifdef or #ifndef that is not closed, and still checks the expression of its #elif", () => {
        expect(preProcReport("//#ifndef-A\na();\n").problems).to.deep.equal([
            "1: Unknown/Unsupported directive [ifndef-A]",
            "1: #ifndef is not closed by an #endif"
        ]);

        expect(preProcReport("//#ifdef!A\na();\n").problems).to.deep.equal([
            "1: Unknown/Unsupported directive [ifdef!A]",
            "1: #ifdef is not closed by an #endif"
        ]);

        expect(preProcError("//#ifdef!A\na();\n//#elif A &&\nb();\n//#endif\n").line).equals(3);
    });

    it("does not evaluate the #elif of a misspelled #if, #ifdef or #ifndef", () => {
        // An #elif that assigns to a name only fails when it is evaluated
        const code = "//#ifdef!X\na();\n//#elif A = 1\nb();\n//#else\nc();\n//#endif\n";
        const { result, problems } = preProcReport(code, { A: true });
        expect(result).equals(code);
        expect(problems).to.deep.equal([ "1: Unknown/Unsupported directive [ifdef!X]" ]);

        expect(preProcError("//#if 0\na();\n//#elif A = 1\nb();\n//#endif\n", { A: true }).line).equals(3);
    });

    it("ends the block of a misspelled #ifdef or #ifndef without a space before the name (such as #ifdefDEBUG) at an #endif without one (such as #endifDEBUG), not the enclosing block", () => {
        const code =
            "//#ifdef A\n" +
            "//#ifdefDEBUG\n" +
            "x();\n" +
            "//#endifDEBUG\n" +
            "y();\n" +
            "//#ifndef_X\n" +
            "z();\n" +
            "//#endif_X\n" +
            "//#endif\n" +
            "always();\n";

        const { result, problems } = preProcReport(code);
        expect(result).equals(code.replace(/^(x|y|z)\(\);$/gm, "//#:(!A) $&"));
        expect(problems).to.deep.equal([
            "2: Unknown/Unsupported directive [ifdefDEBUG]",
            "4: Unknown/Unsupported directive [endifDEBUG]",
            "6: Unknown/Unsupported directive [ifndef_X]",
            "8: Unknown/Unsupported directive [endif_X]"
        ]);
        expect(undefSrc(result)).equals(code);

        expect(preProcReport(code, { A: true }).result).equals(code);
    });

    it("ignores an #endif followed by other text in a block that is not the block of a misspelled #if, #ifdef or #ifndef", () => {
        const code =
            "//#ifdef A\n" +
            "//#endif:a\n" +
            "//#endifA\n" +
            "a();\n" +
            "//#endif\n" +
            "//#ifdef!X\n" +
            "//#ifdef B\n" +
            "b();\n" +
            "//#endif:b\n" +
            "c();\n" +
            "//#endif\n" +
            "d();\n" +
            "//#endif!X\n" +
            "//#endif:extra\n" +
            "always();\n";

        // Lines 2 and 3 do not end the block of line 1, and line 9 does not end the block of line 7 (inside the
        // misspelled block of line 6, which line 13 ends), and line 14 has no block to end
        const { result, problems } = preProcReport(code);
        expect(result).equals(code.replace("a();", "//#:(!A) a();").replace("b();", "//#:(!B) b();").replace("c();", "//#:(!B) c();"));
        expect(problems).to.deep.equal([
            "2: Unknown/Unsupported directive [endif:a]",
            "3: Unknown/Unsupported directive [endifA]",
            "6: Unknown/Unsupported directive [ifdef!X]",
            "9: Unknown/Unsupported directive [endif:b]",
            "13: Unknown/Unsupported directive [endif!X]",
            "14: Unknown/Unsupported directive [endif:extra]"
        ]);
        expect(undefSrc(result)).equals(code);

        expect(preProcReport(code, { A: true, B: true }).result).equals(code);
    });

    it("ends the block of a misspelled #if, #ifdef or #ifndef at an #endif followed by other text also after its #elif or #else", () => {
        [ "//#else", "//#elif B" ].forEach((branch) => {
            const code = "//#ifdef A\n//#ifdef!X\na();\n" + branch + "\nb();\n//#endif:x\nc();\n//#endif\nd();\n";

            const { result, problems } = preProcReport(code);
            expect(result, branch).equals(code.replace(/^(a|b|c)\(\);$/gm, "//#:(!A) $&"));
            expect(problems, branch).to.deep.equal([
                "2: Unknown/Unsupported directive [ifdef!X]",
                "6: Unknown/Unsupported directive [endif:x]"
            ]);

            expect(preProcReport(code, { A: true }).result, branch).equals(code);
        });
    });

    it("does not end the block of a misspelled #if, #ifdef or #ifndef at an #else or #elif followed by other text", () => {
        const code =
            "//#ifdef A\n" +
            "//#ifdef!X\n" +
            "//#else:x\n" +
            "x();\n" +
            "//#elif:x\n" +
            "y();\n" +
            "//#endif\n" +
            "z();\n" +
            "//#endif\n" +
            "always();\n";

        const { result, problems } = preProcReport(code);
        expect(result).equals(code.replace(/^(x|y|z)\(\);$/gm, "//#:(!A) $&"));
        expect(problems).to.deep.equal([
            "2: Unknown/Unsupported directive [ifdef!X]",
            "3: Unknown/Unsupported directive [else:x]",
            "5: Unknown/Unsupported directive [elif:x]"
        ]);

        expect(preProcReport(code, { A: true }).result).equals(code);
    });

    it("ends each of nested misspelled blocks at its own #endif followed by other text", () => {
        const code =
            "//#ifdef A\n" +
            "//#ifdef!outer\n" +
            "//#ifndef-inner\n" +
            "x();\n" +
            "//#endif:inner\n" +
            "y();\n" +
            "//#endif:outer\n" +
            "z();\n" +
            "//#endif\n" +
            "always();\n";

        const { result, problems } = preProcReport(code);
        expect(result).equals(code.replace(/^(x|y|z)\(\);$/gm, "//#:(!A) $&"));
        expect(problems).to.deep.equal([
            "2: Unknown/Unsupported directive [ifdef!outer]",
            "3: Unknown/Unsupported directive [ifndef-inner]",
            "5: Unknown/Unsupported directive [endif:inner]",
            "7: Unknown/Unsupported directive [endif:outer]"
        ]);

        expect(preProcReport(code, { A: true }).result).equals(code);
    });

    it("applies a #define or #undef inside a misspelled block only when the enclosing block is included", () => {
        const code =
            "//#ifdef A\n" +
            "//#ifdef!X\n" +
            "//#define B\n" +
            "//#undef C\n" +
            "//#endif\n" +
            "//#endif\n" +
            "//#ifdef B\n" +
            "b();\n" +
            "//#endif\n" +
            "//#ifdef C\n" +
            "c();\n" +
            "//#endif\n";

        // A is not defined, so B is not defined and C is not removed
        expect(preProcReport(code, { C: true }).result).equals(code.replace("b();", "//#:(!B) b();"));

        // A is defined, so B is defined and C is removed
        expect(preProcReport(code, { A: true, C: true }).result).equals(code.replace("c();", "//#:(!C) c();"));
    });

    it("applies a #define or #undef in the #elif or #else branch of a misspelled block only when the enclosing block is included", () => {
        [ "//#else", "//#elif Y" ].forEach((branch) => {
            const code =
                "//#ifdef A\n" +
                "//#ifdef!X\n" +
                "//#define B\n" +
                branch + "\n" +
                "//#undef C\n" +
                "//#endif\n" +
                "//#endif\n" +
                "//#ifdef B\n" +
                "b();\n" +
                "//#endif\n" +
                "//#ifdef C\n" +
                "c();\n" +
                "//#endif\n";

            // A is not defined, so neither branch applies: B is not defined and C is not removed
            expect(preProcReport(code, { C: true }).result, branch).equals(code.replace("b();", "//#:(!B) b();"));

            // A is defined, so both branches apply: B is defined and C is removed
            expect(preProcReport(code, { A: true, C: true }).result, branch).equals(code.replace("c();", "//#:(!C) c();"));
        });
    });

    it("ends the block of a misspelled #if, #ifdef or #ifndef at an #endif followed by a // comment, as any other block", () => {
        const code =
            "//#ifdef A\n" +
            "//#ifdef!X\n" +
            "a();\n" +
            "//#else // not X\n" +
            "b();\n" +
            "//#endif // X\n" +
            "c();\n" +
            "//#endif\n" +
            "d();\n";

        const { result, problems } = preProcReport(code);
        expect(result).equals(code.replace(/^(a|b|c)\(\);$/gm, "//#:(!A) $&"));
        expect(problems).to.deep.equal([ "2: Unknown/Unsupported directive [ifdef!X]" ]);
        expect(undefSrc(result)).equals(code);

        expect(preProcReport(code, { A: true }).result).equals(code);
    });

    it("reports an #else or #elif after an #else in the chain of a misspelled #if, #ifdef or #ifndef, which still follows the enclosing block", () => {
        const code =
            "//#ifdef A\n" +
            "//#ifdef!X\n" +
            "a();\n" +
            "//#else\n" +
            "b();\n" +
            "//#else\n" +
            "c();\n" +
            "//#elif B\n" +
            "d();\n" +
            "//#endif\n" +
            "e();\n" +
            "//#endif\n" +
            "f();\n";
        const expectedProblems = [
            "2: Unknown/Unsupported directive [ifdef!X]",
            "6: #else after an #else",
            "8: #elif after an #else"
        ];

        const { result, problems } = preProcReport(code);
        expect(result).equals(code.replace(/^(a|b|c|d|e)\(\);$/gm, "//#:(!A) $&"));
        expect(problems).to.deep.equal(expectedProblems);
        expect(undefSrc(result)).equals(code);

        const included = preProcReport(code, { A: true });
        expect(included.result).equals(code);
        expect(included.problems).to.deep.equal(expectedProblems);
    });

    it("returns whether any line was commented out", () => {
        expect(convertFile({ defs: {} }, getLines("a();\n//#ifndef A\nb();\n//#endif\n"))).equals(false);
        expect(convertFile({ defs: {} }, getLines("a();\n//#ifdef A\nb();\n//#endif\n"))).equals(true);
    });

    it("reports misspelled directives and treats them as normal lines", () => {
        const code =
            "//#ifdef A\n" +
            "a();\n" +
            "//#endfi\n" +
            "// #ENDIF\n" +
            "//#esle\n" +
            "//#iffy\n" +
            "c();\n";

        const { result, problems } = preProcReport(code);
        expect(result).equals(
            "//#ifdef A\n" +
            "//#:(!A) a();\n" +
            "//#:(%!A) //%23endfi\n" +
            "//#:(%!A) // %23ENDIF\n" +
            "//#:(%!A) //%23esle\n" +
            "//#:(%!A) //%23iffy\n" +
            "//#:(!A) c();\n");
        expect(problems).to.deep.equal([
            "3: Unknown/Unsupported directive [endfi]",
            "4: Unknown/Unsupported directive [ENDIF]",
            "5: Unknown/Unsupported directive [esle]",
            "6: Unknown/Unsupported directive [iffy]",
            "1: #ifdef is not closed by an #endif"
        ]);
    });

    it("allows a // comment after #else and #endif", () => {
        const code = "//#ifdef A\na();\n//#else // !A\nb();\n//#endif // A\nc();\n//#ifndef A\nd();\n//#else\t//\ne();\n//#endif//A\nf();\n";
        const { result, problems } = preProcReport(code);
        expect(result).equals(
            "//#ifdef A\n//#:(!A) a();\n//#else // !A\nb();\n//#endif // A\nc();\n" +
            "//#ifndef A\nd();\n//#else\t//\n//#:(!A) e();\n//#endif//A\nf();\n");
        expect(problems).to.deep.equal([]);

        // Other text after them is still reported, and does not end the block
        expect(preProcReport("//#ifdef A\na();\n//#endif A\n").problems).to.deep.equal([
            "3: Unknown/Unsupported directive [endif A]",
            "1: #ifdef is not closed by an #endif"
        ]);
    });

    it("allows a tab (or other whitespace) after a directive", () => {
        const code = "//#ifdef\tA\na();\n//#endif\n//#ifndef\tA\nb();\n//#endif\n//#if\tA\nc();\n//#elif\tB\nd();\n//#endif\n" +
            "//#define\tC\t1\n//#undef\tB\n//#if C == 1 && !B\ne();\n//#endif\n";
        const { result, problems } = preProcReport(code, { B: true });
        expect(result).equals(
            "//#ifdef\tA\n//#:(!A) a();\n//#endif\n//#ifndef\tA\nb();\n//#endif\n//#if\tA\n//#:(!{A}) c();\n//#elif\tB\nd();\n//#endif\n" +
            "//#define\tC\t1\n//#undef\tB\n//#if C == 1 && !B\ne();\n//#endif\n");
        expect(problems).to.deep.equal([]);
    });

    it("writes the problems to console.error, with the line number, when no reporter is passed", () => {
        let result: string;
        const errors = captureErrors(() => {
            result = preProc("a();\n//#endfi\n");
        });

        expect(result).equals("a();\n//#endfi\n");
        expect(errors).to.deep.equal([ "Unknown/Unsupported directive [endfi] (line 2)" ]);
    });

    it("does not write to console.error when a reporter is passed", () => {
        const errors = captureErrors(() => {
            preProcReport("//#endfi\n//#endif\n//#ifdef A\n");
        });

        expect(errors).to.deep.equal([]);
    });

    it("passes an error thrown by the reporter on unchanged", () => {
        // On a directive line, on another line and at the end of the file
        [ "//#endif\n", "//#endfi\n", "//#ifdef A\n" ].forEach((src) => {
            const reporterError: any = new Error("Reported");
            reporterError.code = "REPORTER";

            let caught: any = null;
            try {
                convertFile({ defs: {} }, getLines(src), () => {
                    throw reporterError;
                });
            } catch (e) {
                caught = e;
            }

            expect(caught === reporterError, src).equals(true);
            expect(caught.line, src).equals(undefined);
        });
    });
});

describe("convertFile - unbalanced blocks", () => {
    it("reports an #endif, #else or #elif without a matching #if", () => {
        const { result, problems } = preProcReport("a();\n//#endif\n//#else\nb();\n//#elif A\nc();\n");
        expect(result).equals("a();\n//#endif\n//#else\nb();\n//#elif A\nc();\n");
        expect(problems).to.deep.equal([
            "2: #endif without a matching #if, #ifdef or #ifndef",
            "3: #else without a matching #if, #ifdef or #ifndef",
            "5: #elif without a matching #if, #ifdef or #ifndef"
        ]);
    });

    it("checks the expression of an #elif without a matching #if", () => {
        // As for an #elif that is not evaluated
        let problems: string[] = [];
        let error: IPreProcError = null;
        try {
            convertFile({ defs: {} }, getLines("a();\n//#elif DEBUG &&\nb();\n"), (message, line) => {
                problems.push(line + ": " + message);
            });
        } catch (e) {
            error = e;
        }

        expect(problems).to.deep.equal([ "2: #elif without a matching #if, #ifdef or #ifndef" ]);
        expect(error && error.line).equals(2);
        expect(error && error.message).contains("Invalid #elif expression [DEBUG &&]");
        expect(preProcReport("a();\n//#elif DEBUG // only for debug\nb();\n").problems).to.deep.equal([ "2: #elif without a matching #if, #ifdef or #ifndef" ]);
    });

    it("reports each block that is not closed, at the line of its last branch", () => {
        const { result, problems } = preProcReport(
            "//#ifdef A\n" +
            "a();\n" +
            "//#if B\n" +
            "b();\n" +
            "//#else\n" +
            "notB();\n");

        expect(result).equals(
            "//#ifdef A\n" +
            "//#:(!A) a();\n" +
            "//#if B\n" +
            "//#:(!A) b();\n" +
            "//#else\n" +
            "//#:(!A) notB();\n");
        expect(problems).to.deep.equal([
            "1: #ifdef is not closed by an #endif",
            "5: #else is not closed by an #endif"
        ]);
    });

    it("reports the extra #endif when a nested #if is missing", () => {
        // As when TypeScript drops a type-only import together with the comment before it
        expect(preProcReport("//#ifdef A\na();\n//#endif\nb();\n//#endif\n").problems).to.deep.equal([
            "5: #endif without a matching #if, #ifdef or #ifndef"
        ]);
    });

    it("names the directive of each block that is not closed", () => {
        expect(preProcReport("//#ifndef A\n//#if B\n//#ifdef C\n//#elif D\n").problems).to.deep.equal([
            "1: #ifndef is not closed by an #endif",
            "2: #if is not closed by an #endif",
            "4: #elif is not closed by an #endif"
        ]);
    });

    it("reports an #else or #elif after an #else", () => {
        const { result, problems } = preProcReport("//#ifdef A\na();\n//#else\nb();\n//#else\nc();\n//#elif B\nd();\n//#endif\n", { B: true });
        expect(result).equals("//#ifdef A\n//#:(!A) a();\n//#else\nb();\n//#else\n//#:(!!!A) c();\n//#elif B\n//#:(!{B}) d();\n//#endif\n");
        expect(problems).to.deep.equal([
            "5: #else after an #else",
            "7: #elif after an #else"
        ]);
    });

    it("does not report balanced blocks", () => {
        expect(preProcReport("//#ifdef A\n//#if B\nb();\n//#elif C\nc();\n//#else\nd();\n//#endif\n//#endif\n").problems).to.deep.equal([]);
        expect(preProcReport("//#if A\n//#elif B\n//#elif C\n//#else\n//#endif\n").problems).to.deep.equal([]);
    });
});

describe("convertFile - #if expressions", () => {
    it("evaluates names that are not defined as undefined", () => {
        const code = "//#if !DEBUG\nrelease();\n//#endif\n//#if A || B\nab();\n//#endif\n";

        expect(preProc(code, { B: true })).equals(code);
        expect(preProc(code, { DEBUG: true })).equals(
            "//#if !DEBUG\n//#:(!{!DEBUG}) release();\n//#endif\n//#if A || B\n//#:(!{A || B}) ab();\n//#endif\n");
    });

    it("can use globals and typeof", () => {
        const code = "//#if Math.max(V, 2) === 3 && typeof MISSING === \"undefined\"\nok();\n//#endif\n";
        expect(preProc(code, { V: 3 })).equals(code);
        expect(preProc(code, { V: 1 })).not.equals(code);
    });

    it("allows a // comment after the expression", () => {
        const code = "//#if A // only when A is set\na();\n//#endif\n";

        let result: string;
        const errors = captureErrors(() => {
            result = preProc(code, { A: true });
        });

        expect(result).equals(code);
        expect(errors).to.deep.equal([]);
        expect(preProc(code)).equals("//#if A // only when A is set\n//#:(!{A // only when A is set}) a();\n//#endif\n");
    });

    it("throws an error, with the line number, for an invalid expression", () => {
        let err = preProcError("a();\n//#if A &&\na();\n//#endif\n", { A: true });
        expect(err.message).contains("Invalid #if expression [A &&]");
        expect(err.line).equals(2);

        // Also when the #elif is not evaluated, as an earlier branch is included
        err = preProcError("//#if A\na();\n//#elif B(\nb();\n//#endif\n", { A: true });
        expect(err.message).contains("Invalid #elif expression [B(]");
        expect(err.line).equals(3);

        // And inside an excluded block
        err = preProcError("//#ifdef A\n//#if B C\nb();\n//#endif\n//#endif\n");
        expect(err.message).contains("Invalid #if expression [B C]");
        expect(err.line).equals(2);
    });

    it("throws an error for a missing expression, such as a bare #if or #elif", () => {
        // An error, rather than an unknown directive (as for a misspelled #if, whose block would be included or
        // excluded with the enclosing block)
        let err = preProcError("//#ifdef Q\n//#if\nx();\n//#endif\ny();\n//#endif\n");
        expect(err.message).equals("Invalid #if expression [] - the expression is missing");
        expect(err.line).equals(2);

        // Also when an earlier branch is included, so the #elif is not evaluated
        err = preProcError("//#if A\na();\n//#elif\nb();\n//#endif\n", { A: true });
        expect(err.message).equals("Invalid #elif expression [] - the expression is missing");
        expect(err.line).equals(3);

        // Only comments or ";" characters, rather than the syntax error of the code that wraps the expression
        [ "// comment", "/* c */", ";", "; // c", "/* a */ ; /* b */ // c" ].forEach((statement) => {
            expect(preProcError("//#if " + statement + "\na();\n//#endif\n").message, statement).equals("Invalid #if expression [" + statement + "] - the expression is missing");
            expect(preProcError("//#if A\n//#elif\t" + statement + "\n//#endif\n", { A: true }).message, statement).equals("Invalid #elif expression [" + statement + "] - the expression is missing");
        });

        // A tab or "(" after the keyword still starts the expression
        expect(preProc("//#if\tA\na();\n//#endif\n//#if(A)\nb();\n//#endif\n", { A: true })).equals("//#if\tA\na();\n//#endif\n//#if(A)\nb();\n//#endif\n");

        // Also directly after the keyword
        [ ";", "// c", "/* c */", ";// c" ].forEach((statement) => {
            expect(preProcError("//#if" + statement + "\na();\n//#endif\n").message, statement).equals("Invalid #if expression [" + statement + "] - the expression is missing");
            expect(preProcError("//#if A\n//#elif" + statement + "\n//#endif\n", { A: true }).message, statement).equals("Invalid #elif expression [" + statement + "] - the expression is missing");
        });
    });

    it("reads an expression that directly follows the #if or #elif keyword, such as #if!DEBUG", () => {
        const chain = "//#if!A\na();\n//#elif!B\nb();\n//#else\nc();\n//#endif\n";
        expect(preProcReport(chain)).to.deep.equal({
            result: "//#if!A\na();\n//#elif!B\n//#:(!{!B}) b();\n//#else\n//#:(!!{!B}) c();\n//#endif\n",
            problems: []
        });
        expect(preProc(chain, { A: true })).equals("//#if!A\n//#:(!{!A}) a();\n//#elif!B\nb();\n//#else\n//#:(!!B) c();\n//#endif\n");
        expect(preProc(chain, { A: true, B: true })).equals("//#if!A\n//#:(!{!A}) a();\n//#elif!B\n//#:(!{!B}) b();\n//#else\nc();\n//#endif\n");
        expect(preProc("//#if-1\na();\n//#endif\n//#if\"\"\nb();\n//#endif\n")).equals("//#if-1\na();\n//#endif\n//#if\"\"\n//#:(!{\"\"}) b();\n//#endif\n");

        // Its #endif ends this block, not the enclosing one (as it did when it was an unknown directive)
        expect(preProcReport("//#ifdef DEBUG\n//#if!TEST\nx();\n//#endif\ny();\n//#endif\n")).to.deep.equal({
            result: "//#ifdef DEBUG\n//#if!TEST\n//#:(!DEBUG) x();\n//#endif\n//#:(!DEBUG) y();\n//#endif\n",
            problems: []
        });
    });

    it("allows the expression to end with a semicolon, as earlier versions did", () => {
        const code = "//#if DEBUG;\na();\n//#endif\n//#if !DEBUG; // not debug\nb();\n//#endif\n//#if DEBUG ;; \nc();\n//#endif\n";
        expect(preProc(code, { DEBUG: true })).equals(
            "//#if DEBUG;\na();\n//#endif\n//#if !DEBUG; // not debug\n//#:(!{!DEBUG; // not debug}) b();\n//#endif\n//#if DEBUG ;; \nc();\n//#endif\n");

        // Other statements are still invalid
        expect(preProcError("//#if A; B\na();\n//#endif\n").message).contains("Invalid #if expression [A; B]");
    });

    it("allows a semicolon at the end of an expression that contains a ; or // in a string", () => {
        const defs = { A: "x ; // y" };
        const code = "//#if A == \"x ; // y\" ;\na();\n//#endif\n//#if A == \"x ; // y\"; // c;\nb();\n//#endif\n//#if A == \"; //\" ; // c // d\nc();\n//#endif\n";
        expect(preProc(code, defs)).equals(
            "//#if A == \"x ; // y\" ;\na();\n//#endif\n//#if A == \"x ; // y\"; // c;\nb();\n//#endif\n" +
            "//#if A == \"; //\" ; // c // d\n//#:(!{A == \"; //\" ; // c // d}) c();\n//#endif\n");
    });

    it("reports the syntax error of the expression itself, not of the parentheses added around it", () => {
        // The message of the JavaScript engine for the statement compiled on its own (or, for a valid
        // script such as "A; B", as an expression), whose wording can differ between Node versions
        const syntaxError = (statement: string) => {
            try {
                new vm.Script(statement + "\n");
                new Function("return (\n" + statement + "\n);");
            } catch (e) {
                return e.message;
            }

            return "";
        };

        [ "A &&", "(A", "A ? 1", "[A", "A )", "A; B", "A &&; // x", "if (A) B" ].forEach((statement) => {
            const message = preProcError("//#if " + statement + "\na();\n//#endif\n").message;
            expect(syntaxError(statement), statement).not.equals("");
            expect(message, statement).equals("Invalid #if expression [" + statement + "] - " + syntaxError(statement));
        });

        // Not the ")" of the parentheses around the expression
        [ "A &&", "(A", "A ? 1", "[A" ].forEach((statement) => {
            expect(preProcError("//#if " + statement + "\na();\n//#endif\n").message, statement).not.contains("')'");
        });
    });

    it("throws an error for an expression that assigns to or deletes a name, without changing it", () => {
        const changes: { [statement: string]: string } = {
            "DEBUG = 1": "DEBUG",
            "A = 1": "A",
            "A++": "A",
            "A += 1": "A",
            "delete A": "A",
            "this.A = 2": "A",
            "this.B = 2": "B",
            "delete this.A": "A",
            "(() => { B = 1; })()": "B",
            "Object.defineProperty(this, \"B\", { value: 1 })": "B",
            "Object.assign(this, { B: 1 })": "B",
            "Object.setPrototypeOf(this, { B: 1 })": "__proto__",
            "Object.preventExtensions(this)": "this",
            "Object.seal(this)": "this",
            "Object.freeze(this)": "this",
            "__proto__ = { B: 1 }": "__proto__",
            "Math = 1": "Math",
            "undefined = 1": "undefined",
            "delete Math": "Math",
            "globalThis.Math && (console = null)": "console"
        };

        Object.keys(changes).forEach((statement) => {
            let defs: { [key: string]: any } = { A: 1 };
            let err = preProcError("a();\n//#if " + statement + "\nb();\n//#endif\n", defs);
            expect(err.message, statement).equals("Invalid #if expression [" + statement + "] - it may not assign to or delete [" + changes[statement] + "] (use == or === to compare)");
            expect(err.line, statement).equals(2);
            expect(defs, statement).to.deep.equal({ A: 1 });
            expect(Object.isExtensible(defs), statement).equals(true);
        });

        // The definitions of the file stay extensible, so a later #define does not fail
        const context2 = { defs: {} as { [key: string]: any } };
        expect(() => evaluateIf(context2, "Object.preventExtensions(this)")).throws("it may not assign to or delete [this]");
        expect(Object.isExtensible(context2.defs)).equals(true);

        // The definitions passed to evaluateIf are not changed either
        const context = { defs: { A: 1 } as { [key: string]: any } };
        expect(() => evaluateIf(context, "(A = 2, B = 3, delete A)")).throws("it may not assign to or delete [A]");
        expect(context.defs).to.deep.equal({ A: 1 });

        expect(typeof Math.max).equals("function");
        expect(typeof console.error).equals("function");

        // Also in an #elif that is evaluated, and the definitions are not changed for the next lines
        expect(preProcError("//#if 0\n//#elif A = 1\n//#endif\n").message).contains("Invalid #elif expression [A = 1] - it may not assign");
        expect(preProc("//#if A == 1\na();\n//#endif\n//#ifdef A\nb();\n//#endif\n")).equals(
            "//#if A == 1\n//#:(!{A == 1}) a();\n//#endif\n//#ifdef A\n//#:(!A) b();\n//#endif\n");
    });

    it("still reads the globals, and the properties of the definitions", () => {
        const code = "//#if Math.max(A, 2) === 2 && isNaN(\"x\") && parseInt(\"7\") === 7 && typeof process === \"object\" && CFG.a.b === 1 && NaN !== NaN\na();\n//#endif\n";
        expect(preProc(code, { A: 1, CFG: { a: { b: 1 } } })).equals(code);
    });

    it("throws an error for an invalid expression that ends with a semicolon", () => {
        let err = preProcError("//#if A &&;\na();\n//#endif\n", { A: 1 });
        expect(err.message).contains("Invalid #if expression [A &&;] - ");
        expect(err.line).equals(1);

        err = preProcError("//#if A; && B // c\na();\n//#endif\n", { A: 1, B: 1 });
        expect(err.message).contains("Invalid #if expression [A; && B // c] - ");

        // Only the ";" at the end is removed
        const code = "//#if S === \";\" ;\na();\n//#endif\n";
        expect(preProc(code, { S: ";" })).equals(code);
        expect(preProc(code, { S: "" })).equals("//#if S === \";\" ;\n//#:(!{S === \";\" ;}) a();\n//#endif\n");

        // A statement that is only a comment
        expect(preProcError("//#if // c\na();\n//#endif\n").message).equals("Invalid #if expression [// c] - the expression is missing");
    });

    it("allows tabs, several comments and an overlapping /// after the semicolon", () => {
        [
            "//#if A;\t// c",
            "//#if A ;\t;\t",
            "//#if A; /// c",
            "//#if A ; // a; // b; // c ;",
            "//#if A ;// x ;// y"
        ].forEach((directive) => {
            const code = directive + "\na();\n//#endif\n";
            expect(preProc(code, { A: 1 }), directive).equals(code);
        });
    });

    it("allows a semicolon before, between or after the block comments at the end of the expression (optionally followed by a // comment)", () => {
        [
            "//#if A; /* c */",
            "//#if A ;/* c */ // d",
            "//#if A; /* a */ /* b; */ ",
            "//#if A === \"; /*\"; /* c */",
            "//#if A; /* c */;",
            "//#if A; /* c */ ; // d;",
            "//#if A; /* a */ ; /* b */ ;; ",
            "//#if A /* c */; /* d */;",
            "//#if A;\t/* c */\t;\t// d",
            "//#if A; /*/ c */ ;"
        ].forEach((directive) => {
            const code = directive + "\na();\n//#endif\n";
            expect(preProc(code, { A: "; /*" }), directive).equals(code);
        });

        // The ";" must still be at the end of the expression
        [ "A; /* c */ B", "A + ; /* c */ B", "A; /* c", "A; /* c */ ; B", "A; /* c */ ; /* d" ].forEach((statement) => {
            expect(preProcError("//#if " + statement + "\na();\n//#endif\n", { A: 1, B: 1 }).message, statement)
                .contains("Invalid #if expression [" + statement + "] - ");
        });
    });

    it("throws an error for a statement that closes the parentheses around the expression", () => {
        [ "A) || (B", "A); (B", "A) + (A", "A), (B" ].forEach((statement) => {
            expect(preProcError("//#if " + statement + "\na();\n//#endif\n", { A: 1, B: 1 }).message, statement)
                .contains("Invalid #if expression [" + statement + "] - ");
            expect(preProcError("//#if 0\n//#elif " + statement + "\na();\n//#endif\n", { A: 1, B: 1 }).message, statement)
                .contains("Invalid #elif expression [" + statement + "] - ");
        });

        // Expressions with parentheses, brackets and commas
        const code = "//#if (A) || (B) && [A][0] && (() => A)() && (A, B)\na();\n//#endif\n";
        expect(preProc(code, { A: 1, B: 1 })).equals(code);
    });

    it("tries the first and the last 16 comments after a semicolon", () => {
        // 41 "//" with a ";" before them, where the comment starts at the one at the index (from 0):
        // the ones before it are in a string, and the ones after it in the comment
        const statementAt = (index: number) => {
            return "S === \"" + new Array(index + 1).join(";//") + "\"; // c" + new Array(41 - index).join(" ;//");
        };

        [ 0, 1, 15, 25, 39, 40 ].forEach((index) => {
            const code = "//#if " + statementAt(index) + "\na();\n//#endif\n";
            expect(preProc(code, { S: new Array(index + 1).join(";//") }), "" + index).equals(code);
        });

        // The ones in between are not tried
        [ 16, 20, 24 ].forEach((index) => {
            const statement = statementAt(index);
            expect(preProcError("//#if " + statement + "\na();\n//#endif\n", { S: new Array(index + 1).join(";//") }).message, "" + index)
                .contains("Invalid #if expression [" + statement + "] - ");
        });
    });

    it("handles a long run of semicolons quickly", () => {
        const semicolons = new Array(20001).join(" ;");
        const commented = new Array(20001).join(" ;//");
        const start = Date.now();
        expect(preProcError("//#if A" + semicolons + " x\n").message).contains("Invalid #if expression [A ; ;");
        expect(preProc("//#if A" + semicolons + "\na();\n//#endif\n", { A: 1 })).contains("\na();\n");
        expect(preProcError("//#if A &&" + commented + " x\n").message).contains("Invalid #if expression [A && ;// ;//");
        expect(preProc("//#if A" + commented + " x;\na();\n//#endif\n", { A: 1 })).contains("\na();\n");
        expect(Date.now() - start).is.lessThan(2000);
    });

    it("throws an error for prose that matches a directive", () => {
        const err = preProcError("x();\n// # if you need this, enable it\ny();\n");
        expect(err.message).contains("Invalid #if expression [you need this, enable it]");
        expect(err.line).equals(2);
    });

    it("evaluates an expression that throws as false", () => {
        const { result, problems } = preProcReport("//#if CFG.flag\na();\n//#else\nb();\n//#endif\n");
        expect(result).equals("//#if CFG.flag\n//#:(!{CFG.flag}) a();\n//#else\nb();\n//#endif\n");
        expect(problems).to.deep.equal([]);
        expect(preProc("//#if CFG.flag\na();\n//#endif\n", { CFG: { flag: true } })).equals("//#if CFG.flag\na();\n//#endif\n");
    });

    it("supports the parenthesised #if(expr) and #elif(expr) forms", () => {
        const code = "//#if(A)\na();\n//#elif(B)\nb();\n//#else\nc();\n//#endif\n";
        expect(preProc(code, { A: true })).equals("//#if(A)\na();\n//#elif(B)\n//#:(!{[B]}) b();\n//#else\n//#:(!!{[B]}) c();\n//#endif\n");
        expect(preProc(code, { B: true })).equals("//#if(A)\n//#:(!{[A]}) a();\n//#elif(B)\nb();\n//#else\n//#:(![B]) c();\n//#endif\n");
    });

    it("evaluates the names inherited from Object.prototype as undefined", () => {
        const code = "//#if constructor || toString || valueOf || hasOwnProperty\na();\n//#endif\n//#if !toString\nb();\n//#endif\n";
        expect(preProc(code)).equals("//#if constructor || toString || valueOf || hasOwnProperty\n//#:(!{constructor || toString || valueOf || hasOwnProperty}) a();\n//#endif\n//#if !toString\nb();\n//#endif\n");

        // A definition with the same name is used
        expect(preProc("//#if toString === 1\na();\n//#endif\n", { toString: 1 })).equals("//#if toString === 1\na();\n//#endif\n");
    });

    it("uses a definition before a global with the same name", () => {
        const code = "//#if console === \"x\" && typeof Math === \"number\"\na();\n//#endif\n";
        expect(preProc(code, { console: "x", Math: 1 })).equals(code);
        expect(preProc(code)).not.equals(code);
    });

    it("only has the definitions in this", () => {
        const code = "//#if \"TEST\" in this\na();\n//#endif\n//#if this.TEST === 1 && !(\"toString\" in this)\nb();\n//#endif\n";
        expect(preProc(code, { TEST: 1 })).equals(code);
        expect(preProc(code)).equals(
            "//#if \"TEST\" in this\n//#:(!{\"TEST\" in this}) a();\n//#endif\n" +
            "//#if this.TEST === 1 && !(\"toString\" in this)\n//#:(!{this.TEST === 1 && ![\"toString\" in this]}) b();\n//#endif\n");

        // The names inherited from Object.prototype are undefined
        expect(preProc("//#if this.toString || this.constructor\na();\n//#endif\n")).equals(
            "//#if this.toString || this.constructor\n//#:(!{this.toString || this.constructor}) a();\n//#endif\n");
    });
});

describe("convertFile - line endings and restore", () => {
    it("preserves CRLF and CR line endings", () => {
        expect(preProc("//#ifdef DEBUG\r\ndebug();\r\n//#endif\r\n")).equals("//#ifdef DEBUG\r\n//#:(!DEBUG) debug();\r\n//#endif\r\n");
        expect(preProc("//#ifdef DEBUG\rdebug();\r//#endif\r")).equals("//#ifdef DEBUG\r//#:(!DEBUG) debug();\r//#endif\r");
    });

    it("undefSrc restores the original source", () => {
        const code =
            "//#if A\n" +
            "a();\n" +
            "\n" +
            "//#elif B\n" +
            "    b();\n" +
            "//#else\n" +
            "c();\n" +
            "//#endif\n";

        [ {}, { A: true }, { B: true }, { A: true, B: true } ].forEach((defs) => {
            const processed = preProc(code, defs);
            expect(undefSrc(processed)).equals(code);
            // Processing the processed output again (after restoring it) gives the same result
            expect(preProc(undefSrc(processed), defs)).equals(processed);
        });
    });

    it("restores an empty line whose trailing space was removed, without joining it with the next line", () => {
        [ "\n", "\r\n", "\r" ].forEach((eol) => {
            const code = [ "//#ifdef A", "a();", "", "    b();", "", "", "c();", "//#endif", "" ].join(eol);
            const processed = preProc(code);
            expect(processed, JSON.stringify(eol)).equals(
                [ "//#ifdef A", "//#:(!A) a();", "//#:(!A) ", "//#:(!A)     b();", "//#:(!A) ", "//#:(!A) ", "//#:(!A) c();", "//#endif", "" ].join(eol));

            // Such as by an editor that removes the trailing whitespace
            const trimmed = processed.replace(/[ \t]+(?=\r|\n|$)/g, "");
            expect(undefSrc(trimmed), JSON.stringify(eol)).equals(code);
            expect(undefSrc(processed), JSON.stringify(eol)).equals(code);
        });
    });

    it("restores the lines indented with other whitespace, such as a non-breaking space or form feed", () => {
        [
            "\u00a0//#ifdef A\n\u00a0a();\n\u00a0//#endif\n",
            "  //#ifdef A\n\fb();\n  //#endif\n",
            "\t\t//#ifdef A\n\t\u00a0c();\n\t\t//#endif\r\n",
            "//#ifdef A\n\u3000d();\n\u00a0\n//#endif\n"
        ].forEach((code) => {
            const processed = preProc(code);
            expect(processed, JSON.stringify(code)).not.equals(code);

            // Processing it again gives the same result, and the lines are restored once A is defined
            expect(preProc(undefSrc(processed)), JSON.stringify(code)).equals(processed);
            expect(undefSrc(processed), JSON.stringify(code)).equals(code);
            expect(preProc(undefSrc(preProc(undefSrc(processed))), { A: 1 }), JSON.stringify(code)).equals(code);
        });
    });

    it("isCommentedOut matches the lines that undefSrc restores", () => {
        [
            "//#: a();", "//#:(!A) a();", "    //#:(!{A == 1}) a();", "// #: a();", "\t//#:(A)\ta();", "//#:", "//#: ", "//#:(!A)",
            "//#:(%!A) %40a();", "//#:(%!A)", "//#:(%!A)%40a();",
            "//#:a();", "//#:(!A)a();", "//  #: a();", "/ /#: a();", "a(); //#: b();", "//#:() a();", "//#ifdef A", "a();", ""
        ].forEach((line) => {
            expect(isCommentedOut(line), JSON.stringify(line)).equals(undefSrc(line) !== line);
        });

        expect(isCommentedOut("//#: a();")).equals(true);
        expect(isCommentedOut("//#:a();")).equals(false);

        // Not when only the text after a line separator was, as that is not the end of a line here
        expect(isCommentedOut("a();\u2028//#: b();")).equals(false);
        expect(isCommentedOut("a();\u2029  // #:(!A) b();")).equals(false);
        expect(isCommentedOut("//#: a();\u2028b();")).equals(true);

        // A line separator can also be part of the indentation
        [ "\u2028//#: a();", " \u2029 \u2028\t// #:(!A) a();" ].forEach((line) => {
            expect(isCommentedOut(line), JSON.stringify(line)).equals(true);
        });
        expect(undefSrc(" \u2029 \u2028\t// #:(!A) a();")).equals(" \u2029 \u2028\ta();");
    });

    it("restores a source that has many line separators in a linear time", () => {
        // Searching again from each of them takes seconds
        const separators = new Array(40001).join("\u2028");
        [ "a();", "//#ifdef A" ].forEach((text) => {
            expect(undefSrc(separators + text) === separators + text, text).equals(true);
            expect(isCommentedOut(separators + text), text).equals(false);
        });
        expect(undefSrc(separators + "//#: a();") === separators + "a();").equals(true);
        expect(isCommentedOut(separators + "//#: a();")).equals(true);
    });

    it("undefSrc only restores the commented out lines", () => {
        expect(undefSrc("//#: a();\n// #:(!A) b();\n\t//#:(!{B})\tc();\n//#:(!A)\n//#:\n")).equals("a();\nb();\n\tc();\n\n\n");
        expect(undefSrc("\u00a0//\u00a0#:(!A)\u00a0a();\n\f//#:\fb();\n")).equals("\u00a0a();\n\fb();\n");
        // Not a commented out line
        expect(undefSrc("//#:a();\n//#:(!A)b();\n//#:(!A\nb();\n///#: c();\n")).equals("//#:a();\n//#:(!A)b();\n//#:(!A\nb();\n///#: c();\n");
    });
});

describe("convertFile - encoding of the commented out lines", () => {
    // The text of a line, and its text once it is commented out: other tools read annotations in any comment
    const ENCODED: string[][] = [
        [ "const a = /*#__PURE__*/ b();", "const a = /*%23__PURE__*/ b();" ],
        [ "    /** @internal */", "    /** %40internal */" ],
        [ " * @deprecated Use b() @internal", " * %40deprecated Use b() %40internal" ],
        [ "/** @jsx h */", "/** %40jsx h */" ],
        [ "import { a } from \"@internal/b\";", "import { a } from \"%40internal/b\";" ],
        [ "@Component({ size: \"50%\" })", "%40Component({ size: \"50%25\" })" ],
        [ "this.#a = b % 2;", "this.%23a = b %25 2;" ],
        [ "// #region a", "// %23region a" ],
        [ "//#: a();", "//%23: a();" ],
        [ "@ # % %40 %23 %25 %2540 %20 %", "%40 %23 %25 %2540 %2523 %2525 %252540 %2520 %25" ]
    ];

    it("encodes a line that has an @ or a #, so its annotations don't apply to the code that follows", () => {
        ENCODED.forEach(([ text, encoded ]) => {
            const code = "//#ifdef A\n" + text + "\n//#endif\nb();\n";
            const processed = preProc(code);
            expect(processed, text).equals("//#ifdef A\n//#:(%!A) " + encoded + "\n//#endif\nb();\n");

            // The exact line is restored, also when it is processed again before
            expect(undefSrc(processed), text).equals(code);
            expect(preProc(undefSrc(processed)), text).equals(processed);
            expect(preProc(undefSrc(processed), { A: 1 }), text).equals(code);
        });
    });

    it("does not encode the other lines", () => {
        [ "a = b % 2;", "a(\"%40internal %23 %25\");", "a(\"50%\");", "" ].forEach((text) => {
            const code = "//#ifdef A\n" + text + "\n//#endif\n";
            const processed = preProc(code);
            expect(processed, text).equals("//#ifdef A\n//#:(!A) " + text + "\n//#endif\n");
            expect(undefSrc(processed), text).equals(code);
        });

        // Nor the lines that are not excluded
        const included = "//#ifndef A\n/** @internal */\nthis.#a = b % 2;\n//#endif\n// #__PURE__\n";
        expect(preProc(included)).equals(included);
    });

    it("encodes the label, which is not restored", () => {
        const code = "//#if A === \"@internal/a\" // 50% #1\na();\n//#else\nb(\"@c\");\n//#endif\n";
        expect(preProc(code)).equals("//#if A === \"@internal/a\" // 50% #1\n//#:(%!{A === \"%40internal/a\" // 50%25 %231}) a();\n//#else\nb(\"@c\");\n//#endif\n");
        expect(undefSrc(preProc(code))).equals(code);

        const elseProcessed = preProc(code, { A: "@internal/a" });
        expect(elseProcessed).contains("\na();\n//#else\n//#:(%!A === \"%40internal/a\" // 50%25 %231) b(\"%40c\");\n");
        expect(undefSrc(elseProcessed)).equals(code);
    });

    it("restores every combination of the encoded characters", () => {
        let texts = [ "" ];
        let all: string[] = [];
        for (let lp = 0; lp < 5; lp++) {
            const next: string[] = [];
            texts.forEach((text) => {
                [ "@", "#", "%", "2", "3", "4", "5", "0" ].forEach((ch) => next.push(text + ch));
            });
            texts = next;
            all = all.concat(texts);
        }

        const code = "//#ifdef A\n" + all.join("\n") + "\n//#endif\n";
        const processed = preProc(code);
        expect(undefSrc(processed) === code).equals(true);
        expect(processed.split("\n").slice(1, -2).filter((line) => /[@#]/.test(line.replace("//#:", "")))).to.deep.equal([]);
    });

    it("does not decode the lines that 0.1.5 commented out, which it never encoded", () => {
        const text = "a(\"%40internal %23 %25\", \"@b #c 50%\");";
        [ "//#:(!A) ", "//#:(!{A % 2 == 1}) ", "//#:(!!{A}) ", "//#: ", "// #:(!A) " ].forEach((prefix) => {
            expect(undefSrc(prefix + text), prefix).equals(text);
        });
    });

    it("comments out the lines so that 0.1.5 still finds them", () => {
        // The pattern of 0.1.5, which does not decode the line
        // eslint-disable-next-line security/detect-unsafe-regex
        const undef015 = (src: string) => src.replace(/^(\s*)\/\/\s{0,1}#:(\([^\)]+\)){0,1}\s(.*)$/gm, (all, g1, g2, g3) => g1 + g3);
        ENCODED.forEach(([ text, encoded ]) => {
            expect(undef015(preProc("//#ifdef A\n" + text + "\n//#endif\n")), text).equals("//#ifdef A\n" + encoded + "\n//#endif\n");
        });
        expect(undef015(preProc("//#ifdef A\na = \"%40\" % 2;\n//#endif\n"))).equals("//#ifdef A\na = \"%40\" % 2;\n//#endif\n");
    });

    it("keeps the indentation and the line endings of an encoded line", () => {
        [ "\n", "\r\n", "\r" ].forEach((eol) => {
            const code = [ "    //#ifdef A", "    @b()", "  @c()", "\t    @d()", "", "    //#endif", "" ].join(eol);
            const processed = preProc(code);
            expect(processed, JSON.stringify(eol)).equals(
                [ "    //#ifdef A", "    //#:(%!A) %40b()", "  //#:(%!A) %40c()", "\t    //#:(%!A) %40d()", "//#:(!A) ", "    //#endif", "" ].join(eol));
            expect(undefSrc(processed), JSON.stringify(eol)).equals(code);
        });
    });
});

describe("isDirective / parseDirective", () => {
    it("identifies directive lines", () => {
        [
            "//#if A",
            "//#if(A)",
            "// #ifdef A",
            "//# ifndef A",
            "    //#elif B",
            "//#else",
            "//#endif",
            "//#define A 1",
            "//#undef A"
        ].forEach((line) => {
            expect(isDirective(line), line).equals(true);
        });
    });

    it("identifies the directive lines that are reported as unknown directives because of the text after the keyword", () => {
        [
            "//#endif DEBUG", "//#endifDEBUG", "//#endif_X", "//#endif1", "//#endiff", "//#else x", "//#if$X", "//#ifdef\u00e9", "//#ifdefDEBUG",
            "//#ifdef1", "//#ifndef_X", "//#ifdefined", "//#if:why X", "//#ifdef:debug only", "//#ifndef:not traced"
        ].forEach((line) => {
            expect(isDirective(line), line).equals(true);
            // A misspelled #if, #ifdef or #ifndef starts a block, which the #endif closes (but the #if:<comment>,
            // #ifdef:<comment> and #ifndef:<comment> lines of the 0.1.5 README do not, so they are not reported as
            // not closed)
            const end = line.indexOf("//#if") === 0 && line.indexOf(":") === -1 ? "//#endif\n" : "";
            expect(preProcReport(line + "\n" + end).problems, line).to.deep.equal([ "1: Unknown/Unsupported directive [" + line.substring(3) + "]" ]);
        });
    });

    it("does not identify other lines as directives", () => {
        [
            "// #region",
            "//#endregion",
            "//# sourceMappingURL=a.js.map",
            "//#:(!A) a();",
            "//#: a();",
            "//  #if A",
            "/* #if A */",
            "a(); //#if A",
            "//#iffy",
            "//#ifDEBUG",
            "//#elseif A",
            "//#endfi",
            "//#endIf"
        ].forEach((line) => {
            expect(isDirective(line), line).equals(false);
        });
    });

    it("returns the prefix and the trimmed directive", () => {
        expect(parseDirective("    // #ifdef DEBUG  ")).to.deep.equal({ prefix: "    ", directive: "ifdef DEBUG" });
        expect(parseDirective("a();")).equals(null);
    });
});
