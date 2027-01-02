import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import type { UnluacProtoMeta } from 'unluac-js';
import { findFunctionRow, findRequiredScript, type SharedNames } from './links';
import { type Local, type Names, type Place, readNames } from './names';
import { type ListedScript, listFunctionRows } from './rows';
import { listStringLines } from './strings';

/** The places of a function in a script's text, or the whole text with an empty name for the script. */
export interface Declaration {
    /** The start of the function's declaration, like `local function sum(` or `["sum"] = function(`. */
    start: number;
    nameStart: number;
    nameLength: number;
    /** The end of the parenthesis after the parameters. */
    parametersEnd: number;
    /** The end of the function's `end`. */
    end: number;
}

/** A function with a name and its declaration in the script's text. */
export interface ScriptFunction extends Declaration {
    /** The whole name, like `Shape.area` for `function Shape:area()`. */
    name: string;
    /** The index of the nearest function with a name around the function, or -1 without one. */
    parent: number;
    /** The function's first line in the bytecode's source, or 0 for a stripped LuaJIT file and for plain source. */
    sourceStart: number;
    /** The function's last line in the bytecode's source, or 0 like the first line. */
    sourceEnd: number;
}

/**
 * Finds the last part of a function's name in the line that starts the function, like `area` in
 * `function Shape:area()`, `["area"] = function()` or `area = function()`, with the start of the declaration.
 * Returns an empty name at the start of the line and a declaration that starts at `function` for a name that the line
 * writes in another way, like a table key with a quote.
 */
function findName(line: string, name: string): Pick<Declaration, 'start' | 'nameStart' | 'nameLength'> {
    // compares the texts without colons because the method `Shape:area` has the name `Shape.area`
    const dottedLine = line.replaceAll(':', '.');
    const dottedName = name.replaceAll(':', '.');
    // ends the line before the parameters because a string earlier in the line can have the text of a function too
    const lineBeforeParameters = dottedLine.slice(0, dottedLine.lastIndexOf('('));
    const lastStart = dottedName.lastIndexOf('.') + 1;
    const lastPart = dottedName.slice(lastStart);
    const forms = [
        { before: 'local function ', shown: dottedName, after: '' },
        { before: `function ${dottedName.slice(0, lastStart)}`, shown: lastPart, after: '' },
        { before: '["', shown: dottedName, after: '"] = function' },
        { before: '', shown: lastPart, after: ' = function' },
    ];

    for (const { before, shown, after } of forms) {
        // skips an empty last part, like the one of a table key that ends with a dot
        if (shown !== '' && lineBeforeParameters.endsWith(before + shown + after)) {
            const nameStart = lineBeforeParameters.length - after.length - shown.length;

            return { start: nameStart - before.length, nameStart, nameLength: shown.length };
        }
    }

    return { start: lineBeforeParameters.lastIndexOf('function'), nameStart: 0, nameLength: 0 };
}

/** Lists the functions with a name in decompiled bytecode in the order of the text, each with its declaration. */
export function listCompiledFunctions(text: string, protos: UnluacProtoMeta[]): ScriptFunction[] {
    const lines = text.split('\n');
    const lineStarts = [0];
    for (const line of lines) {
        lineStarts.push(lineStarts.at(-1)! + line.length + 1);
    }

    const functions: ScriptFunction[] = [];

    function findDeclaration({ name, generatedLineStart, generatedLineEnd }: UnluacProtoMeta): Declaration {
        // takes the name and the lines without a check because unluac-js reads a function's name from its declaration
        // in the text
        const firstLine = generatedLineStart! - 1;
        const lastLine = generatedLineEnd! - 1;
        const { start, nameStart, nameLength } = findName(lines[firstLine], name!);

        return {
            start: lineStarts[firstLine] + start,
            nameStart: lineStarts[firstLine] + nameStart,
            nameLength,
            parametersEnd: text.indexOf(')', lineStarts[firstLine] + lines[firstLine].lastIndexOf('(')) + 1,
            // finds the function's own `end` because the text starts a new line for each `end`
            end: lineStarts[lastLine] + lines[lastLine].indexOf('end') + 'end'.length,
        };
    }

    function addInnerFunctions({ children }: UnluacProtoMeta, parent: number) {
        // sorts the functions by their lines because LuaJIT stores the functions backwards. A function that the text
        // leaves out doesn't have a line or a name
        const inner = children
            .map(id => protos[id])
            .sort((first, second) => (first.generatedLineStart ?? 0) - (second.generatedLineStart ?? 0));

        for (const child of inner) {
            const { name, lineStart: sourceStart, lineEnd: sourceEnd } = child;
            const innerParent = name ? functions.push({ ...findDeclaration(child), name, parent, sourceStart, sourceEnd }) - 1 : parent;
            addInnerFunctions(child, innerParent);
        }
    }

    addInnerFunctions(protos[0], -1);

    return functions;
}

// adds a token at each place of a local that doesn't have a function's token yet and returns the declarations of the
// locals that the tokens point at
function addLocals(tokens: Token[], listed: Local[]): string[] {
    const locals: string[] = [];
    // start of a name -> the token of the function that the script declares at the name
    const functionTokens = new Map(tokens.filter(({ length }) => length > 0).map(token => [token.start, token]));

    for (const local of listed) {
        const { start, uses, hasValue } = local;
        const places = [start, ...uses];
        const functionPlaces = places.filter(place => functionTokens.has(place));
        const otherPlaces = places.filter(place => !functionTokens.has(place));
        if (otherPlaces.length === 0) {
            continue;
        }

        // points the other names at the function's row when the local doesn't get another value in its declaration
        const isFunction = functionPlaces.length === 1 && (functionPlaces[0] === start || !hasValue);
        const { kind, target } = isFunction
            ? functionTokens.get(functionPlaces[0])!
            : { kind: local.kind, target: formatTarget({ local: locals.push(local.declaration) - 1 }) };

        for (const [index, place] of otherPlaces.entries()) {
            // marks a local's first use as its declaration when a function's token is at the declaration because a
            // document declares each of its locals
            const flags = isFunction || index > 0 ? 0 : flagsOf('', 'declaration');
            tokens.push({ start: place, length: local.name.length, kind, flags, target });
        }
    }

    return locals;
}

// adds a token at each global and field that leads to a function, like `after` in `Timer.after()`, and at the name of
// each required script
function addLinks(tokens: Token[], fileId: number, rows: Row[], { paths, requires }: Names, sharedNames: SharedNames) {
    function addUses(row: number | undefined, uses: Place[]) {
        if (row === undefined) {
            return;
        }

        const { kind, key } = rows[row];
        const target = formatTarget({ fileId, key });
        for (const { start, length } of uses) {
            tokens.push({ start, length, kind, flags: 0, target });
        }
    }

    for (const [path, uses] of paths) {
        if (uses.length > 0) {
            addUses(findFunctionRow(path, sharedNames), uses);
        }
    }

    for (const required of requires) {
        // skips a name over more than 1 line because a token can't cover a line end
        if (required.length > 0) {
            addUses(findRequiredScript(sharedNames, required.name)?.row, [required]);
        }
    }
}

/**
 * Lists the tokens of a script in the order of the text, 1 at the name of each function, at each place of a local or a
 * parameter, at each name that leads to a function and at the name of each required script, with the declarations of
 * the locals. Declares the script itself with an empty token at the text's start because the text doesn't have the
 * script's name.
 */
export function listTokens(fileId: number, rows: Row[], script: ListedScript, sharedNames: SharedNames): { tokens: Token[]; locals: string[] } {
    const { text, firstRow, declarations } = script;
    const tokens = declarations.map(({ nameStart, nameLength }, index): Token => {
        const { kind, key } = rows[firstRow + index];

        return { start: nameStart, length: nameLength, kind, flags: flagsOf('', 'declaration'), target: formatTarget({ fileId, key }) };
    });

    const names = readNames(text, listFunctionRows(script));
    const locals = addLocals(tokens, names.locals);
    addLinks(tokens, fileId, rows, names, sharedNames);
    // sorts the tokens because the names of `first, second = function() end, function() end` are before both functions
    tokens.sort((first, second) => first.start - second.start);

    return { tokens, locals };
}

/** Writes the document of a script with the tokens of `listTokens` and the lines that start inside a string. */
export function writeScript(fileId: number, rows: Row[], script: ListedScript, sharedNames: SharedNames): Document {
    const { tokens, locals } = listTokens(fileId, rows, script, sharedNames);

    return writeTokens(script.text, tokens, locals, listStringLines(script.text));
}
