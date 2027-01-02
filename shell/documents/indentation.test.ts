import type { Token } from '#contract/document';
import { expect, test } from 'bun:test';
import type { TextEditorOptions } from 'vscode';
import type { ReadDocument } from '../files/files';
import { indentDocument, readIndent } from './indentation';

// writes a document with a token for each of the words, which the text has once
function writeDocument(text: string, ...words: string[]): ReadDocument {
    const tokens = words.map((word): Token => ({ start: text.indexOf(word), length: word.length, kind: 'method', flags: 0, target: null }));

    return { text, tokens, locals: ['int area'], isPartial: true };
}

function readWords({ text, tokens }: ReadDocument): string[] {
    return tokens.map(({ start, length }) => text.slice(start, start + length));
}

test("each leading tab becomes the editor's spaces and the tokens move along", () => {
    const words = ['Shape', 'Area', 'width', 'height'];
    const read = writeDocument('class Shape\n{\n\tint Area()\n\t{\n\t\treturn width * height;\n\t}\n}\n', ...words);

    const indented = indentDocument(read, '  ');

    expect(indented.text).toBe('class Shape\n{\n  int Area()\n  {\n    return width * height;\n  }\n}\n');
    expect(readWords(indented)).toEqual(words);
    expect(indented).toMatchObject({ locals: ['int area'], isPartial: true });
});

test('a tab after the start of a line, the spaces after the leading tabs and an empty line stay', () => {
    const read = writeDocument('\tint\tfirst;\n\n\t  int second;\n', 'first', 'second');

    const indented = indentDocument(read, '    ');

    expect(indented.text).toBe('    int\tfirst;\n\n      int second;\n');
    expect(readWords(indented)).toEqual(['first', 'second']);
});

test('a line that starts inside a string keeps its tabs and every token stays on its word', () => {
    const words = ['announce', 'inner', 'area', 'height'];
    const read = { ...writeDocument('\tannounce("first\n\t\tinner", area);\n\treturn height;\n', ...words), stringLines: [1] };

    const indented = indentDocument(read, '    ');

    expect(indented.text).toBe('    announce("first\n\t\tinner", area);\n    return height;\n');
    expect(readWords(indented)).toEqual(words);
});

test('the first line, the last line and an empty line inside a string stay beside lines with more leading tabs', () => {
    const words = ['first', 'second', 'third', 'fourth', 'fifth'];
    const text = '\tfirst\n\t\tsecond\n\n\t\t\tthird\n\tfourth\n\t\tfifth';

    const indented = indentDocument({ ...writeDocument(text, ...words), stringLines: [0, 2, 3, 5] }, '  ');

    expect(indented.text).toBe('\tfirst\n    second\n\n\t\t\tthird\n  fourth\n\t\tfifth');
    expect(readWords(indented)).toEqual(words);
});

test('a token at the start of a line without tabs stays at the start of the line', () => {
    const indented = indentDocument(writeDocument('\tfirst\nsecond\n\tthird\n', 'first', 'second', 'third'), '   ');

    expect(indented.tokens.map(token => token.start)).toEqual([3, 9, 19]);
});

test('a document stays the same object for an indentation with tabs and without a leading tab', () => {
    const tabs = writeDocument('class Shape\n\tint Area\n', 'Area');
    const spaces = writeDocument('class Shape\n    int\tArea\n', 'Area');

    expect(indentDocument(tabs, '\t')).toBe(tabs);
    expect(indentDocument(spaces, '  ')).toBe(spaces);
});

test('a document with more leading tabs on each line keeps every token on its word', () => {
    const words = Array.from({ length: 200 }, (_, index) => `name${index};`);
    const text = words.map((word, index) => `${'\t'.repeat(index % 7)}${word}${index % 3 === 0 ? '\t\n\t' : ''}\n`).join('');

    for (const size of [1, 2, 4, 100]) {
        const indented = indentDocument(writeDocument(text, ...words), ' '.repeat(size));

        expect(indented.text).toBe(text.replace(/^\t+/gm, tabs => ' '.repeat(tabs.length * size)));
        expect(readWords(indented)).toEqual(words);
    }
});

test('an empty document, a line with only tabs and an empty token at the end of a line stay valid', () => {
    const empty = writeDocument('');
    const read = writeDocument('\t\t\n\tend\n', 'end');
    read.tokens.push({ ...read.tokens[0], start: read.text.length - 1, length: 0 });

    const indented = indentDocument(read, '  ');

    expect(indentDocument(empty, '  ')).toBe(empty);
    expect(indented.text).toBe('    \n  end\n');
    expect(indented.tokens.map(({ start, length }) => [start, length])).toEqual([[7, 3], [10, 0]]);
});

test("an indent is the editor's count of spaces or a tab without `insertSpaces`", () => {
    expect(readIndent({ insertSpaces: true, indentSize: 2, tabSize: 8 })).toBe('  ');
    expect(readIndent({ insertSpaces: true, indentSize: 'tabSize', tabSize: 3 })).toBe('   ');
    expect(readIndent({ insertSpaces: false, indentSize: 2, tabSize: 2 })).toBe('\t');
});

test("a tab size in settings.json that isn't a size from 1 to 100 counts like in an editor", () => {
    const readSize = (tabSize: unknown) => readIndent({ insertSpaces: true, indentSize: 'tabSize', tabSize } as TextEditorOptions).length;

    expect(['2', 'wide', null, 0, -3, 1000].map(readSize)).toEqual([2, 4, 4, 1, 1, 100]);
});

test("an `insertSpaces` in settings.json that isn't true or false counts like in an editor", () => {
    const readValue = (insertSpaces: unknown) => readIndent({ insertSpaces, indentSize: 'tabSize', tabSize: 2 } as TextEditorOptions);

    expect([null, 0, '', 'false', 1, 'true'].map(readValue)).toEqual(['\t', '\t', '\t', '\t', '  ', '  ']);
});
