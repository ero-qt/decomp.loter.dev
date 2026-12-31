import { formatTarget, writeTokens } from '#contract/document';
import { failed, ok } from '#contract/reply';
import { readRows, type Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { createEngine, type EngineFile, type EngineParts } from './engine';
import { LoadError } from './loading';
import { createRefusals } from './refusals';

const signal = new AbortController().signal;
const refusals = createRefusals('Text');
const closedFile = failed("The Text engine doesn't have an open file with the id 1.");
const unknownView = failed("The Text engine doesn't have the view hex.");

function listRows(names: string[]): Row[] {
    const row = { kind: 'resource' as const, detail: '', parent: -1, hiddenViews: 0 };

    return names.map((name, key) => ({ ...row, key, name, flags: name.endsWith('.txt') ? flagsOf('', 'document') : 0 }));
}

// creates an engine that reads a file's text as the names of its rows and adds the id of each closed file to `freed`
function createTextHandlers(freed: number[] = [], parts: Partial<EngineParts<EngineFile>> = {}) {
    return createEngine<EngineFile>({
        refusals,
        views: [{ id: 'text' }],
        claims: async name => name.endsWith('.list'),
        async open(_, name, file) {
            if (name === 'lost.list') {
                throw new LoadError("The Text engine couldn't load its reader: Failed to fetch");
            }
            if (name === 'large.list') {
                return refusals.largeFile(name, 1024 * 1024);
            }
            if (name === 'crash.list') {
                throw new Error('Out of bounds memory access');
            }

            return ok({ name, note: 'a note', rows: listRows((await file.text()).split(' ')) });
        },
        close(fileId) {
            freed.push(fileId);

            return ok(undefined);
        },
        read({ row: { name } }) {
            return name === 'broken.txt' ? failed("The engine can't read broken.txt.") : ok(writeTokens(`${name}\n`, [], []));
        },
        describeRow: ({ row }) => ({ text: row.name, container: null, facts: [], missingFile: null }),
        findUsers({ file, row }, callSignal) {
            callSignal.throwIfAborted();

            return [{ user: `${file.name} ${row.name}`, ranges: null }];
        },
        listStrings(fileId, { rows }, callSignal) {
            callSignal.throwIfAborted();

            return rows.map(({ name, key }) => ({ text: name, user: formatTarget({ fileId, key }) }));
        },
        ...parts,
    });
}

async function openFiles(freed?: number[], parts?: Partial<EngineParts<EngineFile>>) {
    const handlers = createTextHandlers(freed, parts);
    await handlers.open(1, 'first.list', new Blob(['a.txt folder broken.txt']), signal);
    await handlers.open(2, 'second.list', new Blob(['b.txt']), signal);

    return handlers;
}

test('createEngine keeps the file that a part opens and lists its rows with its note', async () => {
    const handlers = await openFiles();
    const listing = await handlers.list(1, signal);

    expect(await handlers.claims('first.list', new Blob(), signal)).toEqual(ok(true));
    expect(listing).toMatchObject({ value: { note: 'a note', missingFiles: [] } });
    expect(readRows(listing.value!).map(row => row.name)).toEqual(['a.txt', 'folder', 'broken.txt']);
    expect(await handlers.read(2, 0, 'text', signal)).toEqual(ok(writeTokens('b.txt\n', [], [])));
    expect(await handlers.listStrings(2, signal)).toEqual(ok([{ text: 'b.txt', user: '2:0' }]));
});

test('createEngine lists a file as partial until the part that opened the file read all of it', async () => {
    const file: EngineFile = { name: 'first.list', note: '', rows: listRows(['a.txt']), isPartial: true };
    const handlers = await openFiles([], { open: async () => ok(file) });

    expect(await handlers.list(1, signal)).toMatchObject({ value: { isPartial: true } });

    file.isPartial = false;

    expect(await handlers.list(1, signal)).toMatchObject({ value: { isPartial: false } });
});

test("createEngine doesn't keep a file that a part refuses or can't load its reader for", async () => {
    const handlers = createTextHandlers();

    expect(await handlers.open(1, 'large.list', new Blob(), signal)).toEqual(failed("large.list has more than 1 MB, which the engine can't open."));
    expect(await handlers.list(1, signal)).toEqual(closedFile);

    expect(await handlers.open(1, 'lost.list', new Blob(), signal)).toEqual(failed("The Text engine couldn't load its reader: Failed to fetch"));
    expect(await handlers.list(1, signal)).toEqual(closedFile);
});

test('createEngine refuses a closed file in every call with a file id and lets the part free the file once', async () => {
    const freed: number[] = [];
    const handlers = await openFiles(freed);

    expect(await handlers.close(1, signal)).toEqual(ok(undefined));
    expect(await handlers.close(1, signal)).toEqual(closedFile);
    expect(freed).toEqual([1]);

    expect(await handlers.list(1, signal)).toEqual(closedFile);
    expect(await handlers.read(1, 0, 'hex', signal)).toEqual(closedFile);
    expect(await handlers.listStrings(1, signal)).toEqual(closedFile);
    expect(await handlers.provide(1, 'other.list', new Blob(), signal)).toEqual(closedFile);
    expect((await handlers.list(2, signal)).error).toBeUndefined();
});

test("createEngine returns the part's own reply when it closes a file and removes the file anyway", async () => {
    const refusal = failed("The engine can't free first.list.");
    const handlers = await openFiles([], { close: () => refusal });

    expect(await handlers.close(1, signal)).toEqual(refusal);
    expect(await handlers.list(1, signal)).toEqual(closedFile);
});

test('createEngine passes the file id, the file, the row and the view to the part that reads a document', async () => {
    const handlers = await openFiles([], {
        views: [{ id: 'text' }, { id: 'tree' }],
        read: ({ fileId, file, row }, view) => ok(writeTokens(`${fileId} ${file.name} ${row.name} ${view}`, [], [])),
    });

    expect(await handlers.read(1, 2, 'tree', signal)).toEqual(ok(writeTokens('1 first.list broken.txt tree', [], [])));
});

test("createEngine marks each document of a file whose rows changed after the file's complete listing, until the next listing", async () => {
    const file: EngineFile = { name: 'first.list', note: '', rows: listRows(['a.txt']), isPartial: true };
    const handlers = await openFiles([], { open: async () => ok(file) });
    const readMark = async () => (await handlers.read(1, 0, 'text', signal)).value!.hasNewRows ?? false;

    expect(await readMark()).toBe(false);
    await handlers.list(1, signal);
    file.rows = listRows(['a.txt', 'b.txt']);
    file.isPartial = false;
    // the page lists the file again after a partial listing anyway
    expect(await readMark()).toBe(false);

    await handlers.list(1, signal);
    expect(await readMark()).toBe(false);
    file.rows = listRows(['a.txt', 'b.txt', 'c.txt']);
    expect([await readMark(), await readMark()]).toEqual([true, true]);

    await handlers.list(1, signal);
    expect(await readMark()).toBe(false);
});

test('createEngine refuses to read a file that it started to close', async () => {
    const handlers = await openFiles();

    expect(await Promise.all([handlers.close(1, signal), handlers.read(1, 0, 'text', signal)])).toEqual([ok(undefined), closedFile]);
});

test('createEngine refuses calls for a file that is still opening and keeps the file once it is open', async () => {
    const handlers = createTextHandlers();
    const open = handlers.open(1, 'first.list', new Blob(['a.txt']), signal);

    expect(await Promise.all([handlers.list(1, signal), handlers.close(1, signal)])).toEqual([closedFile, closedFile]);
    expect(await open).toEqual(ok(undefined));
    expect(await handlers.read(1, 0, 'text', signal)).toEqual(ok(writeTokens('a.txt\n', [], [])));
});

test('createEngine keeps an open file when it refuses another file with the same id', async () => {
    const handlers = await openFiles();

    expect((await handlers.open(1, 'large.list', new Blob(), signal)).error).toBeDefined();
    expect(await handlers.read(1, 0, 'text', signal)).toEqual(ok(writeTokens('a.txt\n', [], [])));
});

test("createEngine throws the error of a canceled call and a part's unknown error", async () => {
    const handlers = await openFiles();
    const canceled = AbortSignal.abort();

    await expect(handlers.findReferences('1:0', 'text', canceled)).rejects.toBe(canceled.reason);
    await expect(handlers.listStrings(1, canceled)).rejects.toBe(canceled.reason);
    await expect(handlers.open(3, 'crash.list', new Blob(), signal)).rejects.toThrow('Out of bounds memory access');
    expect((await handlers.list(3, signal)).error).toBe("The Text engine doesn't have an open file with the id 3.");
});

test("createEngine refuses another file, an unknown view, an unknown key, a row without a document and the part's own refusal", async () => {
    const handlers = await openFiles();

    expect(await handlers.provide(1, 'other.list', new Blob(), signal)).toEqual(failed("The Text engine doesn't take other files."));
    expect(await handlers.read(1, 9, 'hex', signal)).toEqual(unknownView);
    expect(await handlers.describe('1:0', 'hex', signal)).toEqual(unknownView);
    expect(await handlers.findReferences('1:0', 'hex', signal)).toEqual(unknownView);
    expect(await handlers.read(1, 9, 'text', signal)).toEqual(failed("first.list doesn't have a symbol with the key 9."));
    expect(await handlers.read(1, 1, 'text', signal)).toEqual(failed("folder doesn't have its own document."));
    expect(await handlers.read(1, 2, 'text', signal)).toEqual(failed("The engine can't read broken.txt."));
});

test("createEngine finds a target's row and passes the text of a symbol outside the open files to the parts for outside symbols", async () => {
    const handlers = await openFiles([], {
        describeOutside: text => ({ text, container: null, facts: [], missingFile: null }),
        resolveOutside: text => text === 'first' ? formatTarget({ fileId: 1, key: 0 }) : null,
        findOutsideUsers: text => [{ user: text, ranges: null }],
    });

    expect(await handlers.describe('2:0', 'text', signal)).toMatchObject({ value: { text: 'b.txt' } });
    expect(await handlers.findReferences('2:0', 'text', signal)).toEqual(ok([{ user: 'second.list b.txt', ranges: null }]));
    expect(await handlers.resolve('2:0', signal)).toEqual(ok('2:0'));

    expect(await handlers.describe('|other', 'text', signal)).toMatchObject({ value: { text: 'other' } });
    expect(await handlers.findReferences('|other', 'text', signal)).toEqual(ok([{ user: 'other', ranges: null }]));
    expect(await handlers.resolve('|other', signal)).toEqual(ok(null));
    expect(await handlers.resolve('|first', signal)).toEqual(ok('1:0'));

    // a local, a row of a closed file, a key after the last row and the key -1
    for (const target of ['L:0', '3:0', '2:5', '2:ffffffff']) {
        expect(await handlers.describe(target, 'text', signal)).toEqual(ok(null));
        expect(await handlers.findReferences(target, 'text', signal)).toEqual(ok([]));
        expect(await handlers.resolve(target, signal)).toEqual(ok(null));
    }
});

test("createEngine finds a row by its key in a file whose keys aren't the rows' indexes", async () => {
    const rows = listRows(['a.txt', 'b.txt', 'c.txt']).map((row, index) => ({ ...row, key: [2, 5, 9][index] }));
    const handlers = await openFiles([], { open: async (_, name) => ok({ name, note: '', rows }) });

    for (const { key, name } of rows) {
        expect(await handlers.read(1, key, 'text', signal)).toEqual(ok(writeTokens(`${name}\n`, [], [])));
        expect(await handlers.describe(`1:${key}`, 'text', signal)).toMatchObject({ value: { text: name } });
        expect(await handlers.findReferences(`1:${key}`, 'text', signal)).toEqual(ok([{ user: `first.list ${name}`, ranges: null }]));
        expect(await handlers.resolve(`1:${key}`, signal)).toEqual(ok(`1:${key}`));
    }

    // the index of a row that has another key
    expect(await handlers.read(1, 1, 'text', signal)).toEqual(failed("first.list doesn't have a symbol with the key 1."));
    expect(await handlers.describe('1:1', 'text', signal)).toEqual(ok(null));
    expect(await handlers.findReferences('1:1', 'text', signal)).toEqual(ok([]));
    expect(await handlers.resolve('1:1', signal)).toEqual(ok(null));
});

test("createEngine doesn't find a symbol outside the open files for an engine without parts for one", async () => {
    const handlers = await openFiles();

    expect(await handlers.describe('|other', 'text', signal)).toEqual(ok(null));
    expect(await handlers.findReferences('|other', 'text', signal)).toEqual(ok([]));
    expect(await handlers.resolve('|other', signal)).toEqual(ok(null));
});

test('createEngine passes the settings to the part that takes them and only has `configure` with that part', async () => {
    const calls: unknown[] = [];
    const handlers = createTextHandlers([], {
        configure(values) {
            calls.push(values);

            return ok(undefined);
        },
    });

    expect(await handlers.configure?.({ shout: true }, signal)).toEqual(ok(undefined));
    expect(calls).toEqual([{ shout: true }]);
    expect(createTextHandlers()).not.toHaveProperty('configure');
});

test("createEngine throws for a text that isn't a target after it refuses an unknown view", async () => {
    const handlers = await openFiles();

    expect(await handlers.describe('area', 'hex', signal)).toEqual(unknownView);
    await expect(handlers.describe('area', 'text', signal)).rejects.toThrow("'area' isn't a target");
    await expect(handlers.findReferences('area', 'text', signal)).rejects.toThrow("'area' isn't a target");
    await expect(handlers.resolve('area', signal)).rejects.toThrow("'area' isn't a target");
});
