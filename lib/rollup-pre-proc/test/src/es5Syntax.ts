/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

import * as ts from "typescript";

// The same check as in the ts-preproc tests

/**
 * Returns `true` when the source of a regular expression has a lookbehind or a named group, that is a
 * "(?<" that is not escaped or in a character class (such as "[(?<]").
 */
function hasLookbehindOrNamedGroup(source: string): boolean {
    let inClass = false;
    for (let lp = 0; lp < source.length; lp++) {
        const ch = source.charAt(lp);
        if (ch === "\\") {
            lp++;
        } else if (inClass) {
            inClass = ch !== "]";
        } else if (ch === "[") {
            inClass = true;
        } else if (source.substring(lp, lp + 3) === "(?<") {
            return true;
        }
    }

    return false;
}

/**
 * Returns `true` when the text (of a string, including its quotes and escapes, or of an identifier)
 * has a code point escape, such as `\u{1F600}`, that is a `\u{` whose backslash is not escaped.
 */
function hasCodePointEscape(text: string): boolean {
    for (let lp = 0; lp < text.length; lp++) {
        if (text.charAt(lp) === "\\") {
            if (text.substring(lp + 1, lp + 3) === "u{") {
                return true;
            }

            lp++;
        }
    }

    return false;
}

/**
 * Returns the syntax that is not ES5 in the code (with its line), allowing the import and export
 * declarations of an ES module.
 */
export function findNonEs5Syntax(fileName: string, code: string): string[] {
    const found: string[] = [];
    const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const add = (node: ts.Node, what: string) => {
        if (found.length < 20) {
            found.push(what + " (line " + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1) + ")");
        }
    };

    const visit = (node: ts.Node) => {
        // A RegExp created from strings (also as a property, such as globalThis.RegExp): its pattern and flags
        if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && node.arguments &&
                ((ts.isIdentifier(node.expression) && node.expression.text === "RegExp") ||
                (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "RegExp"))) {
            const pattern = node.arguments[0];
            const flags = node.arguments[1];
            if (pattern && ts.isStringLiteralLike(pattern) && hasLookbehindOrNamedGroup(pattern.text)) {
                add(node, "Regular expression lookbehind or named group");
            }

            if (flags && ts.isStringLiteralLike(flags) && /[uysdv]/.test(flags.text)) {
                add(node, "Regular expression flag");
            }
        }

        switch (node.kind) {
        case ts.SyntaxKind.ArrowFunction:
        case ts.SyntaxKind.ClassDeclaration:
        case ts.SyntaxKind.ClassExpression:
        case ts.SyntaxKind.TemplateExpression:
        case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
        case ts.SyntaxKind.TaggedTemplateExpression:
        case ts.SyntaxKind.SpreadElement:
        case ts.SyntaxKind.SpreadAssignment:
        case ts.SyntaxKind.ObjectBindingPattern:
        case ts.SyntaxKind.ArrayBindingPattern:
        case ts.SyntaxKind.ForOfStatement:
        case ts.SyntaxKind.ShorthandPropertyAssignment:
        case ts.SyntaxKind.ComputedPropertyName:
        case ts.SyntaxKind.YieldExpression:
        case ts.SyntaxKind.AwaitExpression:
        case ts.SyntaxKind.MetaProperty:
        case ts.SyntaxKind.BigIntLiteral:
            add(node, ts.SyntaxKind[node.kind]);
            break;
        case ts.SyntaxKind.MethodDeclaration:
            add(node, "MethodDeclaration");
            break;
        case ts.SyntaxKind.VariableDeclarationList:
            if (node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) {
                add(node, "let / const");
            }
            break;
        case ts.SyntaxKind.Parameter:
            if ((node as ts.ParameterDeclaration).initializer || (node as ts.ParameterDeclaration).dotDotDotToken) {
                add(node, "Default or rest parameter");
            }
            break;
        case ts.SyntaxKind.FunctionDeclaration:
        case ts.SyntaxKind.FunctionExpression:
            if ((node as ts.FunctionLikeDeclaration).asteriskToken || ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Async) {
                add(node, "Generator or async function");
            }
            if ((node as ts.FunctionLikeDeclaration).parameters.hasTrailingComma) {
                add(node, "Trailing comma after the parameters");
            }
            break;
        case ts.SyntaxKind.CatchClause:
            if (!(node as ts.CatchClause).variableDeclaration) {
                add(node, "Optional catch binding");
            }
            break;
        case ts.SyntaxKind.BinaryExpression:
            if ((node as ts.BinaryExpression).operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                    (ts.isArrayLiteralExpression((node as ts.BinaryExpression).left) || ts.isObjectLiteralExpression((node as ts.BinaryExpression).left))) {
                add(node, "Destructuring assignment");
            }
            if ([ ts.SyntaxKind.AsteriskAsteriskToken, ts.SyntaxKind.AsteriskAsteriskEqualsToken, ts.SyntaxKind.QuestionQuestionToken,
                ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken ]
                .indexOf((node as ts.BinaryExpression).operatorToken.kind) !== -1) {
                add(node, "Operator " + ts.SyntaxKind[(node as ts.BinaryExpression).operatorToken.kind]);
            }
            break;
        case ts.SyntaxKind.PropertyAccessExpression:
        case ts.SyntaxKind.ElementAccessExpression:
        case ts.SyntaxKind.CallExpression:
        case ts.SyntaxKind.NewExpression:
            if ((node as any).questionDotToken) {
                add(node, "Optional chaining");
            }
            if ((node as any).arguments && (node as any).arguments.hasTrailingComma) {
                add(node, "Trailing comma after the arguments");
            }
            if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
                add(node, "Dynamic import");
            }
            break;
        case ts.SyntaxKind.StringLiteral:
        case ts.SyntaxKind.Identifier:
            if (hasCodePointEscape(node.getText())) {
                add(node, "Code point escape");
            }
            break;
        case ts.SyntaxKind.RegularExpressionLiteral:
            if (/[uysdv]/.test(node.getText().substring(node.getText().lastIndexOf("/") + 1))) {
                add(node, "Regular expression flag");
            }
            if (hasLookbehindOrNamedGroup(node.getText().substring(1, node.getText().lastIndexOf("/")))) {
                add(node, "Regular expression lookbehind or named group");
            }
            break;
        case ts.SyntaxKind.NumericLiteral:
            if (/^0[bBoO]|_/.test(node.getText())) {
                add(node, "Numeric literal");
            }
            break;
        }

        ts.forEachChild(node, visit);
    };

    visit(source);
    if ((source as any).parseDiagnostics && (source as any).parseDiagnostics.length) {
        found.push("Parse error: " + ts.flattenDiagnosticMessageText((source as any).parseDiagnostics[0].messageText, "\n"));
    }

    return found;
}
