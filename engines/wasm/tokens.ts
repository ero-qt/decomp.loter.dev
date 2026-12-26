import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import { findDocumentRow } from '#contract/rows';
import { flagsOf, type Kind } from '#contract/symbols';
import type { OpenFile } from './handlers';
import type { ModuleEntry, Space } from './module';

// skips a string, a comment and the name of a struct's field, and takes a WAT name with its `$` or the word `data`,
// which starts a data segment's line that doesn't have a name
const watWords = /"(?:\\.|[^"\\\n])*"?|;;[^\n]*|\(;[\s\S]*?;\)|(?<=\(field |struct\.\w+ \$\S+ )\$\S+|(?<![\w$])(\$[0-9A-Za-z!#$%&'*+\-./:<=>?@\\^_`|~]+|data)/g;

/** A WAT name or keyword with its start in the text. */
interface Word {
    start: number;
    text: string;
    /** The start of the word's line. */
    lineStart: number;
}

const spaceKinds: Record<Space, Kind> = {
    type: 'struct',
    function: 'function',
    table: 'resource',
    memory: 'resource',
    global: 'variable',
    tag: 'event',
    element: 'resource',
    data: 'resource',
};

// a line that defines an entry starts with its keyword and its name, after an indent for a type in a recursion group
const definition = /^ *\((?:func|type|global|table|memory|elem|tag) $/;
const declaration = flagsOf('', 'declaration');
// the start of a section's document before the section's title
const titleStart = ';; ';

// a parameter or local from its keyword to its closing parenthesis, whose type can have parentheses too
const localDeclaration = /\((param|local) \S+ (?:\([^)]*\)|[^()]*)\)/y;

// returns the declaration of a local at its first use, like `(param $width i32)` or `block $label0`, and its kind
function describeLocal(text: string, word: Word): [declaration: string, kind: Kind] {
    localDeclaration.lastIndex = word.start - '(param '.length;
    const group = localDeclaration.exec(text);
    if (group) {
        return [group[0], group[1] === 'param' ? 'parameter' : 'local'];
    }

    const lineEnd = text.indexOf('\n', word.start);

    return [text.slice(word.lineStart, lineEnd < 0 ? text.length : lineEnd).trim(), 'label'];
}

/**
 * Writes a WAT document's tokens. A name of an entry with a row points at the row and declares it on the line that
 * defines it, when the row's document is the read row. Any other name in a function's document is a local, which its
 * first use declares. A section's title declares the section, and the word `data` declares the data segment of its
 * line.
 */
export function writeWatTokens(fileId: number, file: OpenFile, key: number, text: string): Document {
    const item = file.items[key];
    // local's name -> its number in `locals` and its kind
    const localTokens = new Map<string, [number, Kind]>();
    const locals: string[] = [];
    let dataIndex = 0;

    function pointAt(entry: ModuleEntry, isDefinition: boolean): Omit<Token, 'start' | 'length'> | undefined {
        const index = file.entryRows.get(entry);
        if (index === undefined) {
            return undefined;
        }

        const flags = isDefinition && findDocumentRow(file.rows, index) === key ? declaration : 0;

        return { kind: spaceKinds[entry.space], flags, target: formatTarget({ fileId, key: index }) };
    }

    function pickLocal(word: Word): Omit<Token, 'start' | 'length'> {
        const known = localTokens.get(word.text);
        if (known) {
            return { kind: known[1], flags: 0, target: `L:${known[0]}` };
        }

        const [described, kind] = describeLocal(text, word);
        localTokens.set(word.text, [locals.push(described) - 1, kind]);

        return { kind, flags: declaration, target: `L:${locals.length - 1}` };
    }

    function pick(word: Word): Omit<Token, 'start' | 'length'> | undefined {
        const lineStart = text.slice(word.lineStart, word.start);
        if (word.text === 'data') {
            const segment = lineStart === '(' ? file.module.entries.data[dataIndex++] : undefined;

            return segment && pointAt(segment, true);
        }

        const entry = file.nameEntries.get(word.text.slice(1));
        if (entry) {
            return pointAt(entry, definition.test(lineStart));
        }

        return 'title' in item ? undefined : pickLocal(word);
    }

    const tokens: Token[] = [];
    if ('title' in item) {
        tokens.push({
            start: titleStart.length,
            length: item.title.length,
            kind: 'section',
            flags: declaration,
            target: formatTarget({ fileId, key }),
        });
    }

    let lineStart = 0;
    let nextLine = text.indexOf('\n') + 1;
    for (const { index, 1: name } of text.matchAll(watWords)) {
        while (nextLine > 0 && nextLine <= index) {
            lineStart = nextLine;
            nextLine = text.indexOf('\n', lineStart) + 1;
        }

        const picked = name === undefined ? undefined : pick({ start: index, text: name, lineStart });
        if (picked) {
            tokens.push({ ...picked, start: index, length: name.length });
        }
    }

    return writeTokens(text, tokens, locals);
}
