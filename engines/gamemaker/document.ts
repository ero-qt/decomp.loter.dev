import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import { type GmlFunction, readFunctions } from './functions';
import type { OpenGame } from './handlers';
import { findFunction, listObjectNames } from './links';
import type { RowFunction } from './rows';

// ends an empty text with a line end too because the page takes an empty text for a document that it still reads
function normalizeLineEnds(source: string): string {
    const lines = source.replace(/\r\n?/g, '\n');

    return lines.endsWith('\n') ? lines : `${lines}\n`;
}

// finds the row of each function in the order of the text. Skips the functions inside a function without a name because
// they don't have a row. Puts a name after `function` before a name that gets a function as its value, like `area` in
// `area = function()`, because the compiler makes up the name of such a function before 2024
function matchRows(functions: GmlFunction[], rowFunctions: RowFunction[]): Map<GmlFunction, Row> {
    const named = functions.filter(({ name, isInUnnamed }) => name && !isInUnnamed);
    const ordered = [...named.filter(({ isDeclared }) => isDeclared), ...named.filter(({ isDeclared }) => !isDeclared)];
    const functionsByName = Map.groupBy(ordered, ({ name }) => name!.text);
    const matched = new Map<GmlFunction, Row>();

    for (const { row } of rowFunctions) {
        const gmlFunction = functionsByName.get(row.name)?.shift();
        if (gmlFunction) {
            matched.set(gmlFunction, row);
        }
    }

    return matched;
}

/**
 * Lists the tokens of the document of a code entry's row with the document's text, from the entry's GML. Declares the
 * row itself and each function without a name in the text with an empty token at the start of the text. A script with 1
 * function can have the same row as that function. Links each other name that means a function to the function's row.
 */
export function listTokens(fileId: number, source: string, game: OpenGame, key: number): { text: string; tokens: Token[] } {
    const text = normalizeLineEnds(source);
    const row = game.rows[key];
    const rowFunctions = game.codes.get(key)!.functions;
    const { functions, names } = readFunctions(text, game.hasEscapes);
    const functionRows = matchRows(functions, rowFunctions);

    const places = new Map([...functionRows].map(([{ name }, functionRow]) => [functionRow, name!]));
    const declaredRows = new Set([row, ...rowFunctions.map(({ row: functionRow }) => functionRow)]);
    const tokens = [...declaredRows].map((declared): Token => {
        const name = places.get(declared);
        const target = formatTarget({ fileId, key: declared.key });

        return { start: name?.start ?? 0, length: name?.text.length ?? 0, kind: declared.kind, flags: flagsOf('', 'declaration'), target };
    });

    const objectNames = listObjectNames(game, row);
    for (const name of names) {
        const used = findFunction(name, functionRows, game.globals, objectNames);
        if (used) {
            const { start, text: { length } } = name.token;
            tokens.push({ start, length, kind: 'function', flags: 0, target: formatTarget({ fileId, key: used.key }) });
        }
    }

    // puts the empty tokens before a name that is at the start of the text too
    tokens.sort((first, second) => first.start - second.start || first.length - second.length);

    return { text, tokens };
}

/** Writes the document of a code entry's row from the entry's GML. */
export function writeDocument(fileId: number, source: string, game: OpenGame, key: number): Document {
    const { text, tokens } = listTokens(fileId, source, game, key);

    return writeTokens(text, tokens, []);
}

/**
 * Finds the declaration of a function in the GML of the code entry that declares the function, like
 * `function scr_damage(arg0, arg1)`. Returns `undefined` for a function without a name in the text.
 */
export function findDeclaration(source: string, hasEscapes: boolean, rowFunctions: RowFunction[], row: Row): string | undefined {
    const text = normalizeLineEnds(source);
    const matched = matchRows(readFunctions(text, hasEscapes).functions, rowFunctions);
    const [gmlFunction] = [...matched].find(([, functionRow]) => functionRow === row) ?? [];

    return gmlFunction && text.slice(gmlFunction.start, gmlFunction.end);
}
