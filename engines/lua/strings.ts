import { formatTarget } from '#contract/document';
import type { StringUse } from '#contract/engine';
import type { Row } from '#contract/rows';
import { cutString, maxStringLength, maxStrings } from '../shared/limits';
import { findStringLines } from '../shared/string-lines';
import type { ListedScript, LuaRows } from './rows';

/** A string in a script's text, from its opening quote or brackets to the end of its closing ones. */
interface LuaString {
    start: number;
    end: number;
    /** The start of the text between the quotes or brackets, after the line end that Lua skips in a long string. */
    textStart: number;
    textEnd: number;
    /** Whether the string is between brackets, where Lua doesn't read escapes. */
    isLong: boolean;
}

// the longest part of a literal that the engine decodes, which is enough for a cut string because a script writes a
// UTF-16 code unit with up to 12 characters, like `\226\156\147`
const maxLiteralLength = 12 * (maxStringLength + 1);
// a run of escaped bytes, also with `\z` between them, a code point, the escape that skips the ASCII spaces and line
// ends after it, or any other escape
const escapes = /((?:\\(?:\d{1,3}|x[\da-fA-F]{2})(?:\\z[\t-\r ]*)*)+)|\\u\{([\da-fA-F]+)\}|\\z[\t-\r ]*|\\([^])/g;
const controlCharacters: Record<string, string> = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
const maxCodePoint = 0x10ffff;
// keeps a byte order mark because the mark is a part of the string
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

// decodes a run of escaped bytes, like `\226\x9C\147`
function decodeBytes(escapedBytes: string): string {
    const bytes = escapedBytes.replace(/\\z[\t-\r ]*/g, '').slice(1).split('\\');

    return decoder.decode(Uint8Array.from(bytes, byte => Number(byte.replace('x', '0x'))));
}

// writes a mark for a surrogate and for a number above Unicode's last code point, which Lua's escape can have
function decodeCodePoint(hex: string): string {
    const codePoint = Number.parseInt(hex, 16);

    return codePoint > maxCodePoint ? '\ufffd' : String.fromCodePoint(codePoint).toWellFormed();
}

/** Decodes the escapes in a string between its quotes. */
export function decodeEscapes(literal: string): string {
    return literal.replace(escapes, (_, bytes?: string, codePoint?: string, character = '') => {
        if (bytes) {
            return decodeBytes(bytes);
        }

        return codePoint ? decodeCodePoint(codePoint) : (controlCharacters[character] ?? character);
    });
}

// finds the quote that ends a string with escapes, or the line end or the text's end for a string without the quote
function findStringEnd(text: string, quote: string, start: number): number {
    // finds the escapes too because an escaped quote or line end doesn't end the string
    const ends = /\\z[\t-\r ]*|\\[^]|["'\n]/g;
    ends.lastIndex = start;
    let match = ends.exec(text);
    while (match && match[0] !== quote && match[0] !== '\n') {
        match = ends.exec(text);
    }

    return match?.index ?? text.length;
}

// finds the strings of a script in the order of the text
function* findStrings(text: string): Generator<LuaString> {
    // finds a comment or the start of a literal, with the equals signs between the brackets of a long string
    const starts = /--(?:\[(=*)\[[^]*?(?:\]\1\]|$)|[^\n]*)|\[(=*)\[\n?|["']/g;
    // skips a first line that starts with `#` like Lua does, for a line like `#!/usr/bin/env lua`
    starts.lastIndex = text.startsWith('#') ? text.indexOf('\n') : 0;

    for (let match = starts.exec(text); match; match = starts.exec(text)) {
        const [opening, , equals] = match;
        if (opening.startsWith('--')) {
            continue;
        }

        const isLong = equals !== undefined;
        const textStart = starts.lastIndex;
        const textEnd = isLong ? text.indexOf(`]${equals}]`, textStart) : findStringEnd(text, opening, textStart);
        // stops at a long string without its end because Lua reads the rest of the text as the string
        if (textEnd < 0) {
            break;
        }
        // goes on after the line of a string without its quote because the next lines can have whole strings
        if (!isLong && text[textEnd] !== opening) {
            starts.lastIndex = textEnd;
            continue;
        }

        starts.lastIndex = textEnd + (isLong ? equals.length + 2 : 1);

        yield { start: match.index, end: starts.lastIndex, textStart, textEnd, isLong };
    }
}

/** Lists the lines of a script's text that start inside a string, for the `stringLines` of a document. */
export function listStringLines(text: string): number[] {
    // only reads the strings of a text with a long string, an escaped line end or `\z`, which skips line ends
    const canHaveLines = /\[=*\[|\\[\nz]/.test(text);

    return canHaveLines ? findStringLines(text, findStrings(text)) : [];
}

function addStrings(strings: StringUse[], fileId: number, rows: Row[], { text, firstRow, declarations }: ListedScript) {
    const listed = new Set<string>();
    // the indexes of the string's row and of the next function's row, counted from the script's row
    let user = 0;
    let next = 1;

    for (const { textStart, textEnd, isLong } of findStrings(text)) {
        if (strings.length >= maxStrings) {
            break;
        }

        // starts at the last function whose parameters end before the string, then goes up past the functions that end
        // before the string
        while (next < declarations.length && declarations[next].parametersEnd < textStart) {
            user = next++;
        }
        while (declarations[user].end < textStart) {
            user = rows[firstRow + user].parent - firstRow;
        }

        const literal = text.slice(textStart, Math.min(textEnd, textStart + maxLiteralLength));
        const string = cutString(isLong ? literal : decodeEscapes(literal));
        const use = `${user} ${string}`;
        if (string !== '' && !listed.has(use)) {
            listed.add(use);
            strings.push({ text: string, user: formatTarget({ fileId, key: rows[firstRow + user].key }) });
        }
    }
}

/**
 * Lists the strings of a file's scripts with the row of the innermost function that uses each, or the script's row,
 * each once per row and without empty strings. Reads the literals of the scripts' texts because unluac-js's constants
 * mix the strings with the names of globals and fields.
 */
export function listStrings(fileId: number, { rows, scripts }: LuaRows): StringUse[] {
    const strings: StringUse[] = [];
    for (const script of scripts) {
        addStrings(strings, fileId, rows, script);
    }

    return strings;
}
