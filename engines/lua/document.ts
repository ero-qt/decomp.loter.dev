import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import type { UnluacProtoMeta } from 'unluac-js';
import type { ListedScript } from './rows';

/** The places of a function in the decompiled text, or the whole text with an empty name for the script. */
export interface Declaration {
    /** The start of the function's declaration, like `local function sum(` or `["sum"] = function(`. */
    start: number;
    nameStart: number;
    nameLength: number;
    /** The place of the parenthesis before the parameters. */
    parametersStart: number;
    /** The end of the function's `end`. */
    end: number;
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

/** Finds the whole text as the script's declaration, then the declaration of each row's function in the text. */
export function findDeclarations(text: string, rowFunctions: UnluacProtoMeta[]): Declaration[] {
    // doesn't split the text of a script without functions because plain source can have 16 MB of empty lines
    const lines = rowFunctions.length > 0 ? text.split('\n') : [];
    const lineStarts = [0];
    for (const line of lines) {
        lineStarts.push(lineStarts.at(-1)! + line.length + 1);
    }

    const declarations = rowFunctions.map(({ name, generatedLineStart, generatedLineEnd }) => {
        // takes the name and the lines without a check because unluac-js reads a function's name from its declaration
        // in the text
        const firstLine = generatedLineStart! - 1;
        const lastLine = generatedLineEnd! - 1;
        const { start, nameStart, nameLength } = findName(lines[firstLine], name!);

        return {
            start: lineStarts[firstLine] + start,
            nameStart: lineStarts[firstLine] + nameStart,
            nameLength,
            parametersStart: lineStarts[firstLine] + lines[firstLine].lastIndexOf('('),
            // finds the function's own `end` because the text starts a new line for each `end`
            end: lineStarts[lastLine] + lines[lastLine].indexOf('end') + 'end'.length,
        };
    });

    return [{ start: 0, nameStart: 0, nameLength: 0, parametersStart: 0, end: text.length }, ...declarations];
}

/**
 * Writes the document of a script, whose text declares each function at its name. Declares the script itself with an
 * empty token at the text's start because the text doesn't have the script's name.
 */
export function writeScript(fileId: number, rows: Row[], { text, firstRow, declarations }: ListedScript): Document {
    const tokens = declarations.map(({ nameStart, nameLength }, index): Token => {
        const { kind, key } = rows[firstRow + index];

        return { start: nameStart, length: nameLength, kind, flags: flagsOf('', 'declaration'), target: formatTarget({ fileId, key }) };
    });

    return writeTokens(text, tokens, []);
}
