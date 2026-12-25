import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import { type GmlToken, tokenize } from './gml';

// finds the last token of the function at the index, which is the first `}` outside the function's other brackets, or
// the last token of the text for an unclosed function
function findFunctionEnd(tokens: GmlToken[], start: number): number {
    let depth = 0;
    for (let index = start; index < tokens.length; index++) {
        const { type, text } = tokens[index];
        if (type !== 'symbol') {
            continue;
        }

        if (text === '(' || text === '{') {
            depth++;
        } else if (text === ')' || text === '}') {
            depth--;
            if (depth === 0 && text === '}') {
                return index;
            }
        }
    }

    return tokens.length - 1;
}

// finds the names at which a text declares its functions, each with its places in the order of the text. Skips the
// functions inside a function without a name because they don't have a row. Puts a name after `function` before a name
// that gets a function as its value, like `area` in `area = function()`, because the compiler makes up the name of such
// a function before 2024
function findNames(text: string, hasEscapes: boolean): Map<string, GmlToken[]> {
    const tokens = tokenize(text, hasEscapes).filter(({ type }) => type !== 'comment');
    const declared: GmlToken[] = [];
    const assigned: GmlToken[] = [];

    for (let index = 0; index < tokens.length; index++) {
        if (tokens[index].type !== 'keyword' || tokens[index].text !== 'function') {
            continue;
        }

        const next = tokens[index + 1];
        if (next?.type === 'identifier') {
            declared.push(next);
            continue;
        }

        const name = tokens[index - 2];
        const sign = tokens[index - 1]?.text;
        // leaves out the `b` of `a ? b : function()`, which isn't the name of a struct's member
        const isMember = sign === ':' && ['{', ','].includes(tokens[index - 3]?.text);
        if (name?.type === 'identifier' && (sign === '=' || isMember)) {
            assigned.push(name);
        }

        index = findFunctionEnd(tokens, index);
    }

    return Map.groupBy([...declared, ...assigned], ({ text }) => text);
}

/**
 * Writes the document of a code entry's row from the entry's GML, with a token at the name of each function. Declares
 * the row itself and each function without a name in the text with an empty token at the start of the text. A script
 * with 1 function can have the same row as that function.
 */
export function writeDocument(fileId: number, source: string, hasEscapes: boolean, row: Row, functions: Row[]): Document {
    // ends an empty text with a line end too because the page takes an empty text for a document that it still reads
    const lines = source.replace(/\r\n?/g, '\n');
    const text = lines.endsWith('\n') ? lines : `${lines}\n`;

    function declare({ kind, key }: Row, start = 0, length = 0): Token {
        return { start, length, kind, flags: flagsOf('', 'declaration'), target: formatTarget({ fileId, key }) };
    }

    const names = findNames(text, hasEscapes);
    const tokens = functions.includes(row) ? [] : [declare(row)];
    for (const functionRow of functions) {
        const name = names.get(functionRow.name)?.shift();
        tokens.push(declare(functionRow, name?.start, name?.text.length));
    }

    // puts the empty tokens before a name that is at the start of the text too
    tokens.sort((first, second) => first.start - second.start || first.length - second.length);

    return writeTokens(text, tokens, []);
}
