import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import type { LuaRows } from './rows';

/**
 * Finds the last part of a function's name in the line that starts the function, like `area` in
 * `function Shape:area()`, `["area"] = function()` or `area = function()`. Returns an empty range at the start of the
 * line for a name that the line writes in another way, like a table key with a quote.
 */
function findName(line: string, name: string): { start: number; length: number } {
    // compares the texts without colons because the method `Shape:area` has the name `Shape.area`
    const dottedLine = line.replaceAll(':', '.');
    const dottedName = name.replaceAll(':', '.');
    // ends the line before the parameters because a string earlier in the line can have the text of a function too
    const lineBeforeParameters = dottedLine.slice(0, dottedLine.lastIndexOf('('));
    const lastStart = dottedName.lastIndexOf('.') + 1;
    const lastPart = dottedName.slice(lastStart);
    const forms = [
        { before: `function ${dottedName.slice(0, lastStart)}`, shown: lastPart, after: '' },
        { before: '["', shown: dottedName, after: '"] = function' },
        { before: '', shown: lastPart, after: ' = function' },
    ];

    for (const { before, shown, after } of forms) {
        // skips an empty last part, like the one of a table key that ends with a dot
        if (shown !== '' && lineBeforeParameters.endsWith(before + shown + after)) {
            return { start: lineBeforeParameters.length - after.length - shown.length, length: shown.length };
        }
    }

    return { start: 0, length: 0 };
}

/**
 * Writes the document of a script, whose text declares each function at its name. Declares the script itself with an
 * empty token at the text's start because the text doesn't have the script's name.
 */
export function writeScript(fileId: number, { text, rows, rowFunctions }: LuaRows & { text: string }): Document {
    const lines = text.split('\n');
    const lineStarts = [0];
    for (const line of lines) {
        lineStarts.push(lineStarts.at(-1)! + line.length + 1);
    }

    const tokens: Token[] = [];

    function declare({ kind, key }: Row, start: number, length: number) {
        tokens.push({ start, length, kind, flags: flagsOf('', 'declaration'), target: formatTarget({ fileId, key }) });
    }

    const [script, ...functionRows] = rows;
    declare(script, 0, 0);
    for (const [index, row] of functionRows.entries()) {
        // takes the line without a check because unluac-js reads a function's name from its declaration in the text
        const lineIndex = rowFunctions[index + 1].generatedLineStart! - 1;
        const { start, length } = findName(lines[lineIndex], row.name);
        declare(row, lineStarts[lineIndex] + start, length);
    }

    return writeTokens(text, tokens, []);
}
