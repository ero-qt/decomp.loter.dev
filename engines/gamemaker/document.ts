import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import type { Row } from '#contract/rows';
import { flagsOf, type Kind } from '#contract/symbols';
import { findStringLines } from '../shared/string-lines';
import { type GmlFunction, readFunctions } from './functions';
import { type GmlToken, tokenize } from './gml';
import { findNamedRow, formatGlobalTarget, listObjectNames } from './links';
import type { OpenGame, RowFunction } from './rows';

const declarationFlags = flagsOf('', 'declaration');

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
 * The text of a document with its tokens in the order of the text, the declarations of its local variables and the
 * lines that start inside a string.
 */
export interface ListedDocument {
    text: string;
    tokens: Token[];
    locals: string[];
    stringLines: number[];
}

/**
 * Lists the tokens of the document of a code entry's row with the document's text, from the entry's GML. Declares the
 * row itself, each function without a name in the text and each global variable that the text doesn't set with an empty
 * token at the start of the text. A script with 1 function can have the same row as that function. Points every other
 * name of a function, an asset or a global variable at its row and each name of a local variable at the variable.
 */
export function listTokens(fileId: number, source: string, game: OpenGame, key: number): ListedDocument {
    const text = normalizeLineEnds(source);
    const row = game.rows[key];
    const { functions: rowFunctions, variables: variableRows } = game.codes.get(key)!;
    const { functions, locals, globalVariables, names, strings } = readFunctions(text, game.hasEscapes);
    const functionRows = matchRows(functions, rowFunctions);
    // start of the name that declares a function -> the function's row
    const functionStarts = new Map([...functionRows].map(([{ name }, functionRow]) => [name!.start, functionRow]));

    const places = new Map([...functionRows].map(([{ name }, functionRow]) => [functionRow, name!]));
    for (const { token } of globalVariables.filter(({ isSet }) => isSet)) {
        const variableRow = game.variables.get(token.text)?.row;
        if (variableRow && variableRows.includes(variableRow) && !places.has(variableRow)) {
            // uses an empty token when the name already declares the function that the variable gets
            places.set(variableRow, functionStarts.has(token.start) ? { ...token, text: '' } : token);
        }
    }

    const tokens: Token[] = [];
    // adds a token unless the name already declares a function
    function add({ start, text: { length } }: GmlToken, kind: Kind, target: string) {
        if (!functionStarts.has(start)) {
            tokens.push({ start, length, kind, flags: 0, target });
        }
    }

    for (const declared of new Set([row, ...rowFunctions.map(({ row: functionRow }) => functionRow), ...variableRows])) {
        const { start = 0, text: { length } = '' } = places.get(declared) ?? {};
        tokens.push({ start, length, kind: declared.kind, flags: declarationFlags, target: formatTarget({ fileId, key: declared.key }) });
    }

    const objectNames = listObjectNames(game, row);
    for (const name of names) {
        const used = findNamedRow(name, functionRows, game.globals, objectNames);
        if (used) {
            add(name.token, used.kind, formatTarget({ fileId, key: used.key }));
        }
    }

    const declaredPlaces = new Set(places.values());
    for (const { token } of globalVariables.filter(({ token: name }) => !declaredPlaces.has(name))) {
        add(token, 'variable', formatGlobalTarget({ fileId, file: game, name: token.text }));
    }

    const declarations: string[] = [];
    for (const { token, kind, declaration, uses } of locals) {
        // points the names of a variable at the function that it gets when the function has a row
        const functionRow = functionStarts.get(token.start);
        const target = formatTarget(functionRow ? { fileId, key: functionRow.key } : { local: declarations.push(declaration) - 1 });
        if (!functionRow) {
            tokens.push({ start: token.start, length: token.text.length, kind, flags: declarationFlags, target });
        }
        for (const use of uses) {
            add(use, functionRow?.kind ?? kind, target);
        }
    }

    // puts the empty tokens before a name that is at the start of the text too
    tokens.sort((first, second) => first.start - second.start || first.length - second.length);

    const stringLines = findStringLines(text, strings.map(({ start, text: { length } }) => ({ start, end: start + length })));

    return { text, tokens, locals: declarations, stringLines };
}

/** Writes the document of a code entry's row from the entry's GML. */
export function writeDocument(fileId: number, source: string, game: OpenGame, key: number): Document {
    const { text, tokens, locals, stringLines } = listTokens(fileId, source, game, key);

    return writeTokens(text, tokens, locals, stringLines);
}

// writes a function's head of more than 1 line on 1 line, with `...` for the code between 2 braces, because the lines
// and the braces of that code change with the engine's settings
function shortenHead(head: string, hasEscapes: boolean): string {
    if (!head.includes('\n')) {
        return head;
    }

    let shortened = '';
    let end = 0;
    // the count of open braces around the token and the start of the code in the outermost braces
    let depth = 0;
    let codeStart = 0;

    for (const { type, start, text } of tokenize(head, hasEscapes)) {
        const brace = type === 'symbol' ? text : '';
        if (brace === '}') {
            depth--;
        }

        if (brace === '}' && depth === 0) {
            const code = head.slice(codeStart, start);
            shortened += code.includes('\n') ? ' ... }' : `${code}}`;
        } else if (depth === 0) {
            let space = head.slice(end, start);
            if (space.includes('\n')) {
                const isInBrackets = '(['.includes(shortened.at(-1)!) || ')]'.includes(text);
                space = isInBrackets ? '' : ' ';
            }
            shortened += space + text;
        }

        end = start + text.length;
        if (brace === '{') {
            if (depth === 0) {
                codeStart = end;
            }
            depth++;
        }
    }

    return shortened;
}

/**
 * Finds the declaration of a function in the GML of the code entry that declares the function, like
 * `function scr_damage(arg0, arg1)`, on 1 line. Returns `undefined` for a function without a name in the text.
 */
export function findDeclaration(source: string, hasEscapes: boolean, rowFunctions: RowFunction[], row: Row): string | undefined {
    const text = normalizeLineEnds(source);
    const matched = matchRows(readFunctions(text, hasEscapes).functions, rowFunctions);
    const [gmlFunction] = [...matched].find(([, functionRow]) => functionRow === row) ?? [];

    return gmlFunction && shortenHead(text.slice(gmlFunction.start, gmlFunction.end), hasEscapes);
}
