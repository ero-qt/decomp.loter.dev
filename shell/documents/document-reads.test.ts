import { expect, mock, test } from 'bun:test';
import type { EventEmitter, Uri } from 'vscode';
import type { ReadDocument } from '../files/files';

mock.module('../start/api', () => ({
    vscode: {
        Uri: { parse: (text: string) => ({ toString: () => text }) },
        window: { withProgress: (_options: unknown, task: () => Promise<void>) => task() },
    },
}));
const { DocumentReads } = await import('./document-reads');

const first = { toString: () => 'decomp:/first' } as Uri;
const second = { toString: () => 'decomp:/second' } as Uri;

// reads each document as 1 indented line, with `settings.indent` as the settings' indent, and keeps the URI of each
// read and of each fired change
function createReads() {
    const settings = { indent: '    ' };
    const readUris: string[] = [];
    const changedUris: string[] = [];
    const changedDocument = { fire: (uri: Uri) => changedUris.push(uri.toString()) } as unknown as EventEmitter<Uri>;
    const reads = new DocumentReads(changedDocument, async (uri): Promise<ReadDocument> => {
        readUris.push(uri.toString());

        return { text: '\tline\n', tokens: [], locals: [] };
    }, () => settings.indent);
    const readText = async (uri: Uri) => (await reads.wait(uri)).text;

    return { reads, settings, readUris, changedUris, readText };
}

test('a changed indent changes the document once, in the text of the read before', async () => {
    const { reads, readUris, changedUris, readText } = createReads();
    reads.keepIndent(first);
    expect(await readText(first)).toBe('    line\n');

    reads.changeIndent(first, '  ');
    reads.changeIndent(first, '  ');
    reads.keepIndent(first);

    expect(await readText(first)).toBe('  line\n');
    expect(changedUris).toEqual(['decomp:/first']);
    expect(readUris).toEqual(['decomp:/first']);
});

test('an indent that changes before the read ends is in the text of every caller', async () => {
    const { reads, readUris, readText } = createReads();
    reads.keepIndent(first);
    const texts = [readText(first), readText(first)];

    reads.changeIndent(first, '\t');

    expect(await Promise.all(texts)).toEqual(['\tline\n', '\tline\n']);
    expect(readUris).toHaveLength(1);
});

test("a closed document forgets its editor's indent and opens with the settings' indent", async () => {
    const { reads, readText } = createReads();
    reads.keepIndent(first);
    reads.changeIndent(first, '  ');
    expect(await readText(first)).toBe('  line\n');

    reads.forget(first.toString(), true);
    reads.dropIndent(first);

    expect(await readText(first)).toBe('    line\n');
});

test('a document read again keeps the indent of its editor', async () => {
    const { reads, readUris, readText } = createReads();
    reads.keepIndent(first);
    reads.changeIndent(first, '  ');
    await readText(first);

    reads.forget(first.toString());

    expect(await readText(first)).toBe('  line\n');
    expect(readUris).toHaveLength(2);
});

test("changed settings only change the open documents that they affect and don't read a closed tab's document", async () => {
    const { reads, settings, readUris, changedUris, readText } = createReads();
    const closed = { toString: () => 'decomp:/closed' } as Uri;
    for (const uri of [first, second, closed]) {
        reads.keepIndent(uri);
        await readText(uri);
    }

    reads.forget(closed.toString(), true);
    settings.indent = '  ';
    reads.applySettingsIndent(uri => uri.toString() !== first.toString());

    expect(changedUris).toEqual(['decomp:/second']);
    expect(await Promise.all([first, second].map(readText))).toEqual(['    line\n', '  line\n']);
    expect(readUris).toHaveLength(3);
    expect(await readText(closed)).toBe('  line\n');
});
