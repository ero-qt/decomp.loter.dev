/** The type of a part of a GML text. Every sign that isn't part of another type is a symbol. */
export type GmlTokenType = 'identifier' | 'keyword' | 'string' | 'number' | 'comment' | 'symbol';

/** A part of a GML text at its place, in UTF-16 code units. */
export interface GmlToken {
    type: GmlTokenType;
    start: number;
    text: string;
}

const keywords = new Set([
    'and',
    'begin',
    'break',
    'case',
    'catch',
    'continue',
    'default',
    'delete',
    'div',
    'do',
    'else',
    'end',
    'enum',
    'exit',
    'finally',
    'for',
    'function',
    'globalvar',
    'if',
    'mod',
    'new',
    'not',
    'or',
    'repeat',
    'return',
    'static',
    'switch',
    'then',
    'throw',
    'try',
    'until',
    'var',
    'while',
    'with',
    'xor',
]);

// matches 1 part that isn't a string, with a group for each type. Reads an unclosed block comment to the text's end
const partPattern = new RegExp(
    [
        String.raw`\s+`,
        String.raw`(?<comment>//[^\n]*|/\*(?:[^]*?\*/|[^]*))`,
        String.raw`(?<number>(?:0x|\$)[\da-f_]+|#(?:[\da-f]{8}|[\da-f]{6})(?!\w)|0b[01_]+|\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)`,
        // takes the names that the decompiler writes for the compiler's functions too, like `@@This@@`
        String.raw`(?<identifier>[a-z_]\w*|@[\w@]*)`,
        // leaves the `$` of `[$"` to the template string because the decompiler writes an array like `[$"{hp}!", 1]`
        String.raw`\?\?=?|[<>=!+\-*/%&|^:]=|\+\+|--|&&|\|\||\^\^|<<|>>|<>|\[(?:[|?#@]|\$(?!"))|[^]`,
    ].join('|'),
    'iuy',
);

// finds the end of a string's text, which is the first of the characters or the text's end, and skips each escape
function findStringEnd(text: string, start: number, characters: string): number {
    let index = start;
    while (index < text.length && !characters.includes(text[index])) {
        index += text[index] === '\\' ? 2 : 1;
    }

    return Math.min(index, text.length);
}

/**
 * Reads the parts of a GML text without the spaces between them, in the order of the text. A template string has a
 * string token for each part around its fields and the tokens of the code in the fields. The strings of GameMaker:
 * Studio 1 don't have escapes and are between quotes of both kinds. An unclosed string or comment goes to the text's
 * end.
 */
export function tokenize(text: string, hasEscapes: boolean): GmlToken[] {
    const tokens: GmlToken[] = [];
    // the count of open braces in each template string's field around the position, from the outer to the inner field
    const fields: number[] = [];
    let position = 0;

    function add(type: GmlTokenType, end: number) {
        if (end > position) {
            tokens.push({ type, start: position, text: text.slice(position, end) });
            position = end;
        }
    }

    // adds the part of a template string up to its closing quote or to its next field with the field's brace
    function addTemplatePart(start: number) {
        const end = findStringEnd(text, start, '"{');
        if (text[end] === '{') {
            add('string', end);
            add('symbol', end + 1);
            fields.push(0);
        } else {
            add('string', Math.min(end + 1, text.length));
        }
    }

    // adds a string without escapes up to the next quote
    function addVerbatimString(quote: string, start: number) {
        const end = text.indexOf(quote, start);
        add('string', end === -1 ? text.length : end + 1);
    }

    while (position < text.length) {
        const character = text[position];
        const next = text[position + 1];

        if (hasEscapes && character === '"') {
            add('string', Math.min(findStringEnd(text, position + 1, '"') + 1, text.length));
        } else if (hasEscapes && character === '$' && next === '"') {
            addTemplatePart(position + 2);
        } else if (hasEscapes && character === '@' && (next === '"' || next === "'")) {
            addVerbatimString(next, position + 2);
        } else if (!hasEscapes && (character === '"' || character === "'")) {
            addVerbatimString(character, position + 1);
        } else if (character === '}' && fields.at(-1) === 0) {
            add('symbol', position + 1);
            fields.pop();
            addTemplatePart(position);
        } else {
            partPattern.lastIndex = position;
            const { 0: part, groups } = partPattern.exec(text)!;
            if (fields.length > 0 && (part === '{' || part === '}')) {
                fields[fields.length - 1] += part === '{' ? 1 : -1;
            }

            if (groups!.comment) {
                add('comment', position + part.length);
            } else if (groups!.number) {
                add('number', position + part.length);
            } else if (groups!.identifier) {
                add(keywords.has(part) ? 'keyword' : 'identifier', position + part.length);
            } else if (part.trim() === '') {
                position += part.length;
            } else {
                add('symbol', position + part.length);
            }
        }
    }

    return tokens;
}
