import { formatTarget } from '#contract/document';
import type { StringUse } from '#contract/engine';
import { cutString, maxStringLength, maxStrings } from '../shared/limits';
import type { OpenFile } from './handlers';

// the longest part of a literal that the engine decodes, which is enough for a cut string because the text writes a
// UTF-16 code unit with up to 12 characters, like `\226\156\147`
const maxLiteralLength = 12 * (maxStringLength + 1);
// a run of escaped bytes, or any other escape
const escapes = /((?:\\\d{1,3})+)|\\([^])/g;
// leaves out the other control characters because unluac-js writes them as bytes
const controlCharacters: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
// keeps a byte order mark because the mark is a part of the string
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function decodeEscapes(literal: string): string {
    return literal.replace(escapes, (_, bytes: string | undefined, character: string) => {
        return bytes ? decoder.decode(Uint8Array.from(bytes.slice(1).split('\\'), Number)) : (controlCharacters[character] ?? character);
    });
}

// finds the quote that ends a string with escapes, or returns -1 without one
function findQuote(text: string, quote: string, start: number): number {
    let end = start;
    while (end < text.length && text[end] !== quote) {
        end += text[end] === '\\' ? 2 : 1;
    }

    return end < text.length ? end : -1;
}

/**
 * Lists the strings of a script with the row of the innermost function that uses each, or the script's row, each once
 * per row and without empty strings. Reads the literals of the decompiled text because unluac-js's constants mix the
 * strings with the names of globals and fields.
 */
export function listStrings(fileId: number, { text, rows, declarations }: Pick<OpenFile, 'text' | 'rows' | 'declarations'>): StringUse[] {
    const strings: StringUse[] = [];
    const listed = new Set<string>();
    // finds a comment or the start of a literal, with the equals signs between the brackets of a long string
    const starts = /--\[\[[^]*?(?:\]\]|$)|--[^\n]*|\[(=*)\[\n?|["']/g;
    let user = 0;
    let next = 1;

    for (let match = starts.exec(text); match && strings.length < maxStrings; match = starts.exec(text)) {
        const [opening, equals] = match;
        if (opening.startsWith('--')) {
            continue;
        }

        const isLong = equals !== undefined;
        const start = starts.lastIndex;
        const end = isLong ? text.indexOf(`]${equals}]`, start) : findQuote(text, opening, start);
        // stops at a literal without an end, which only happens after a comment with brackets inside the comment
        if (end < 0) {
            break;
        }

        starts.lastIndex = end + (isLong ? equals.length + 2 : 1);

        // starts at the last function whose parameters start before the string, then goes up past the functions that
        // end before the string
        while (next < rows.length && declarations[next].parametersStart < start) {
            user = next++;
        }
        while (declarations[user].end < start) {
            user = rows[user].parent;
        }

        const literal = text.slice(start, Math.min(end, start + maxLiteralLength));
        const string = cutString(isLong ? literal : decodeEscapes(literal));
        const use = `${user} ${string}`;
        if (string !== '' && !listed.has(use)) {
            listed.add(use);
            strings.push({ text: string, user: formatTarget({ fileId, key: user }) });
        }
    }

    return strings;
}
