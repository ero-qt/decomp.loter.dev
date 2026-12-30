import { type Document, writeTokens } from '#contract/document';
import type { Listing, StringUse } from '#contract/engine';
import { fakeManifest } from '#contract/fake';
import type { Manifest } from '#contract/manifest';
import { EngineError } from '#contract/reply';
import { type Row, writeRows } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from 'bun:test';
import type { QuickPickItem } from 'vscode';
import type { RowDocuments } from '../documents/documents';
import type { SiteEngine } from '../start/engines';
import type { OpenFile } from './files';

class FakeEmitter<Value> {
    private readonly listeners: ((value: Value) => void)[] = [];
    readonly event = (listener: (value: Value) => void) => {
        this.listeners.push(listener);

        return { dispose: () => undefined };
    };

    fire(value: Value) {
        for (const listener of this.listeners) {
            listener(value);
        }
    }
}

/** A picker without a page, whose `type` stands for the visitor's typing. */
class FakeQuickPick {
    items: QuickPickItem[] = [];
    activeItems: QuickPickItem[] = [];
    busy = false;
    private readonly typed = new FakeEmitter<string>();
    readonly onDidChangeValue = this.typed.event;
    readonly onDidAccept = new FakeEmitter<void>().event;
    readonly onDidHide = new FakeEmitter<void>().event;

    show() {}

    type(value: string) {
        this.typed.fire(value);
    }
}

let picker: FakeQuickPick;

mock.module('../start/api', () => ({
    vscode: {
        EventEmitter: FakeEmitter,
        SymbolInformation: class {},
        ThemeColor: class {},
        ThemeIcon: class {},
        TreeItem: class {
            constructor(readonly label: string) {}
        },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1 },
        window: { createQuickPick: () => (picker = new FakeQuickPick()) },
        workspace: { openTextDocument: async () => undefined },
    },
}));
mock.module('../symbols/icons', () => ({ drawIcon: () => undefined }));
const { OpenFiles } = await import('./files');
const { SymbolPicker } = await import('../search/symbol-picker');
const { SymbolsTree } = await import('../symbols/tree');

// the timer from before the fake timers
const runSoon = setImmediate;

// runs the promise jobs before and after the fake timers because a listing schedules its timer in a promise job
async function waitFor(milliseconds: number) {
    await new Promise<void>(resolve => runSoon(resolve));
    jest.advanceTimersByTime(milliseconds);
    await new Promise<void>(resolve => runSoon(resolve));
}

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

function writeListing(names: string[], listing: Partial<Listing> = {}): Listing {
    const row = { kind: 'class', flags: flagsOf('', 'document'), parent: -1, detail: '', hiddenViews: 0 } as const;
    const rows: Row[] = names.map((name, key) => ({ ...row, name, key }));

    return { ...writeRows(rows), note: '', missingFiles: [], ...listing };
}

interface PendingListing {
    fileId: number;
    resolve(listing: Listing): void;
    reject(error: Error): void;
}

/**
 * Opens `game.fake` in an engine whose `list` calls wait in `pending` until the test settles them. Adds another
 * engine with the same calls for each of the other manifests. Collects the events of the open files: `change`, or the
 * row names or the error's text of a listing after a partial or failed listing.
 */
async function openGame(manifest = fakeManifest, ...otherManifests: Manifest[]) {
    const pending: PendingListing[] = [];
    const events: string[] = [];
    let openCount = 0;
    let stringsCount = 0;
    const document: Document = { ...writeTokens('class main\n', [], []) };
    const engine = {
        claims: async () => true,
        open: async () => ++openCount,
        close: async () => undefined,
        provide: async () => undefined,
        list(fileId: number) {
            const { promise, resolve, reject } = Promise.withResolvers<Listing>();
            pending.push({ fileId, resolve, reject });

            return promise;
        },
        read: async () => document,
        listStrings: async (): Promise<StringUse[]> => [{ text: `call ${++stringsCount}`, user: null }],
    };
    const openFiles = new OpenFiles([manifest, ...otherManifests].map(manifest => ({ manifest, engine }) as unknown as SiteEngine));
    const pick = (path: string) => ({ file: new File([], path), path });
    await openFiles.open([pick('game.fake')]);
    openFiles.onDidChange(() => events.push('change'));
    openFiles.onDidListAgain(({ result }) => {
        events.push(result.status === 'fulfilled' ? result.value.rows.map(row => row.name).join(' ') : result.reason.message);
    });

    return { openFiles, file: openFiles.files[0], pending, events, pick, document };
}

async function readNames(openFiles: InstanceType<typeof OpenFiles>, file: OpenFile): Promise<string[]> {
    return (await openFiles.list(file)).rows.map(row => row.name);
}

test('OpenFiles lists a file again 1 second after each partial listing until the listing is complete', async () => {
    const { openFiles, file, pending, events } = await openGame();
    const first = openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));

    await waitFor(999);
    expect(pending).toHaveLength(1);
    expect(openFiles.list(file)).toBe(first);

    await waitFor(1);
    expect(pending).toHaveLength(2);
    pending[1].resolve(writeListing(['main', 'player'], { isPartial: true }));
    await waitFor(1000);
    expect(pending).toHaveLength(3);
    pending[2].resolve(writeListing(['enemy', 'main', 'player']));
    await waitFor(60000);

    expect(pending).toHaveLength(3);
    expect(await readNames(openFiles, file)).toEqual(['enemy', 'main', 'player']);
    expect((await first).isPartial).toBe(true);
    expect(events).toEqual(['main player', 'enemy main player']);
});

test("OpenFiles doesn't list a file again while the engine still lists it, and then waits a second after the reply", async () => {
    const { openFiles, file, pending } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(1000);

    await waitFor(5000);
    expect(pending).toHaveLength(2);

    pending[1].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(999);
    expect(pending).toHaveLength(2);
    await waitFor(1);
    expect(pending).toHaveLength(3);
});

test('OpenFiles lists the strings again beside each new listing', async () => {
    const { openFiles, file, pending } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    const texts = async () => (await openFiles.listStrings(file)).map(({ text }) => text);

    expect(await texts()).toEqual(['call 1']);
    await waitFor(999);
    expect(await texts()).toEqual(['call 1']);

    await waitFor(1);
    pending[1].resolve(writeListing(['main']));
    expect(await texts()).toEqual(['call 2']);
    await waitFor(5000);
    expect(await texts()).toEqual(['call 2']);
});

test("OpenFiles lists a file again at once after a document of a file with new rows, but not after another document", async () => {
    const { openFiles, file, pending, events, document } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main']));
    expect(await openFiles.listStrings(file)).toMatchObject([{ text: 'call 1' }]);

    await openFiles.read(file, 1, 'code');
    await waitFor(5000);
    expect(pending).toHaveLength(1);

    document.hasNewRows = true;
    await openFiles.read(file, 1, 'code');
    expect(pending).toHaveLength(2);
    pending[1].resolve(writeListing(['main', 'player']));
    await waitFor(5000);

    expect(pending).toHaveLength(2);
    expect(events).toEqual(['main player']);
    expect(await openFiles.listStrings(file)).toMatchObject([{ text: 'call 2' }]);
});

test("OpenFiles doesn't list a file again for a document that comes after the file closed", async () => {
    const { openFiles, file, pending, events, document } = await openGame();
    document.hasNewRows = true;
    const read = openFiles.read(file, 1, 'code');
    await openFiles.close(file);
    await read;

    expect(pending).toHaveLength(0);
    expect(events).toEqual(['change']);
});

test("OpenFiles doesn't list a file again after the file closed", async () => {
    const { openFiles, file, pending, events } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(500);

    await openFiles.close(file);
    await waitFor(5000);

    expect(pending).toHaveLength(1);
    expect(events).toEqual(['change']);
});

test('OpenFiles drops a listing that comes after another file replaced its file', async () => {
    const { openFiles, file, pending, events, pick } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(1000);

    await openFiles.open([pick('game.fake')]);
    pending[1].resolve(writeListing(['main', 'player'], { isPartial: true }));
    await waitFor(5000);

    expect(pending.map(({ fileId }) => fileId)).toEqual([1, 1]);
    expect(events).toEqual(['change', 'change']);
});

test("OpenFiles leaves out a listing that another file's open dropped while the engine still wrote the listing", async () => {
    const { openFiles, file, pending, events, pick } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(1000);

    // the page lists both files after the open to pair them
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    expect(pending.map(({ fileId }) => fileId)).toEqual([1, 1, 2, 1]);
    pending[1].resolve(writeListing(['dropped'], { isPartial: true }));
    pending[3].resolve(writeListing(['main', 'player']));
    await waitFor(5000);

    expect(pending).toHaveLength(4);
    expect(await readNames(openFiles, file)).toEqual(['main', 'player']);
    expect(events).toEqual(['change', 'main player']);
});

test('OpenFiles lists a file again after a provided file dropped the partial listing', async () => {
    const { openFiles, file, pending, events, pick } = await openGame({ ...fakeManifest, keepsCompanions: true });
    const missingFiles = [{ name: 'game.notes', reason: 'not loaded', isCompanion: true }];
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true, missingFiles }));

    await openFiles.load(file, 'game.notes', pick('game.notes'));
    await waitFor(1000);
    expect(pending).toHaveLength(2);
    pending[1].resolve(writeListing(['main', 'player']));
    await waitFor(5000);

    expect(events).toEqual(['change', 'main player']);
});

test('OpenFiles stops after a listing that failed and lists the file again on the next call', async () => {
    const { openFiles, file, pending, events } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(1000);

    pending[1].reject(new EngineError("The engine can't list game.fake."));
    await waitFor(5000);

    expect(pending).toHaveLength(2);
    expect(events).toEqual(["The engine can't list game.fake."]);

    void openFiles.list(file);
    expect(pending).toHaveLength(3);
});

test("OpenFiles doesn't list a file again for an older partial listing after a newer listing failed", async () => {
    const { openFiles, file, pending, events, pick } = await openGame();
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(500);

    // the page lists both files after the open to pair them
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    expect(pending.map(({ fileId }) => fileId)).toEqual([1, 2, 1]);
    pending[2].reject(new EngineError("The engine can't list game.fake."));
    await waitFor(5000);

    expect(pending).toHaveLength(3);
    expect(events).toEqual(['change', "The engine can't list game.fake."]);
});

test("OpenFiles doesn't list a file again for a dropped listing that comes after the newer listing failed", async () => {
    const { openFiles, file, pending, events, pick } = await openGame();
    void openFiles.list(file);
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    expect(pending.map(({ fileId }) => fileId)).toEqual([1, 2, 1]);

    pending[2].reject(new EngineError("The engine can't list game.fake."));
    await waitFor(0);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(5000);

    expect(pending).toHaveLength(3);
    expect(events).toEqual(['change']);
});

test.each([
    { claim: 'fires 1 change for the linked files', hasLinkedFiles: true, changedPaths: ['game.fake'] },
    { claim: 'fires a change for each unlinked file', hasLinkedFiles: false, changedPaths: ['game.fake', 'second.fake'] },
])("OpenFiles only drops the changed engine's listings and strings and $claim", async ({ hasLinkedFiles, changedPaths }) => {
    const manifest = { ...fakeManifest, hasLinkedFiles };
    const { openFiles, file, pick } = await openGame(manifest, { ...manifest, id: 'other', extensions: ['.other'] });
    await openFiles.open([pick('second.fake')]);
    await openFiles.open([pick('third.other')]);
    await waitFor(0);
    for (const openFile of openFiles.files) {
        void openFiles.list(openFile);
        void openFiles.listStrings(openFile);
    }
    const paths: string[] = [];
    openFiles.onDidChange(({ picked }) => paths.push(picked.path));

    openFiles.refreshFiles(file.siteEngine!);

    expect(paths).toEqual([...changedPaths]);
    const kept = openFiles.files.map(({ picked, listing, strings }) => [picked.path, listing !== undefined, strings !== undefined]);
    expect(kept).toEqual([['game.fake', false, false], ['second.fake', false, false], ['third.other', true, true]]);
});

test("SymbolsTree only refreshes a file's row for a new listing with another note or other rows", async () => {
    const { openFiles, pending } = await openGame();
    const tree = new SymbolsTree(openFiles);
    const [fileRow] = await tree.getChildren();
    const refreshed: unknown[] = [];
    tree.onDidChangeTreeData(viewRow => refreshed.push(viewRow));
    const rows = tree.getChildren(fileRow);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await rows;

    const listNext = async (listing: Listing) => {
        await waitFor(1000);
        pending.at(-1)!.resolve(listing);
        await waitFor(0);
    };
    await listNext(writeListing(['main'], { isPartial: true }));
    expect(refreshed).toEqual([]);

    await listNext(writeListing(['main'], { isPartial: true, note: '1 script left' }));
    expect(refreshed).toEqual([fileRow]);
    expect(fileRow.description).toBe('1 script left');

    await listNext(writeListing(['main', 'player'], { note: '1 script left' }));
    expect(refreshed).toEqual([fileRow, fileRow]);
    expect((await tree.getChildren(fileRow)).map(({ label }) => label)).toEqual(['main', 'player']);
});

test("SymbolsTree only refreshes a file's row for another note after returning the rows below it", async () => {
    const { openFiles, pending } = await openGame();
    const tree = new SymbolsTree(openFiles);
    const [fileRow] = await tree.getChildren();
    const steps: string[] = [];
    tree.onDidChangeTreeData(() => steps.push('refresh'));

    void Promise.resolve(tree.getChildren(fileRow)).then(() => steps.push('rows'));
    pending[0].resolve(writeListing(['main'], { note: '1 script left' }));
    await waitFor(0);

    expect(steps).toEqual(['rows', 'refresh']);
});

test("SymbolsTree shows why the engine didn't list a file again, without another call to the engine", async () => {
    const { openFiles, pending } = await openGame();
    const tree = new SymbolsTree(openFiles);
    const [fileRow] = await tree.getChildren();
    const rows = tree.getChildren(fileRow);
    pending[0].resolve(writeListing(['main'], { isPartial: true, note: '1 script left' }));
    await rows;
    await waitFor(1000);

    pending[1].reject(new EngineError("The engine can't list game.fake."));
    await waitFor(5000);

    expect((await tree.getChildren())[0].description).toBe("The engine can't list game.fake.");
    expect(pending).toHaveLength(2);
});

const shapesFile = { name: 'shapes.fake', reason: 'not loaded', isCompanion: false };

// creates a new object for each listing like the replies of an engine's worker
function createNotesFile() {
    return { name: 'game.notes', reason: 'not loaded', isCompanion: true };
}

// reads the labels at the top of the tree and the labels below the missing files' row
async function readMissingFiles(tree: InstanceType<typeof SymbolsTree>) {
    const [first, ...others] = await tree.getChildren();
    const isMissingFilesRow = first?.id === 'missing files';

    return {
        top: [first, ...others].map(row => row?.label),
        below: isMissingFilesRow ? (await tree.getChildren(first)).map(({ label, tooltip }) => [label, tooltip]) : [],
    };
}

test('SymbolsTree shows the missing files of collapsed files that open one after another without an extra listing', async () => {
    const { openFiles, pending, pick } = await openGame();
    const tree = new SymbolsTree(openFiles);

    // opens the files without waiting for the first file's listings, like 3 fast drops
    await Promise.all(['a.fake', 'b.fake', 'c.fake'].map(path => openFiles.open([pick(path)])));
    await waitFor(0);
    const newest = pending.slice(-4);
    expect(newest.map(({ fileId }) => fileId).toSorted()).toEqual([1, 2, 3, 4]);
    for (const { fileId, resolve } of pending) {
        resolve(writeListing([], { missingFiles: fileId === 1 ? [] : [shapesFile] }));
    }
    const listedCount = pending.length;
    await waitFor(5000);

    expect(pending).toHaveLength(listedCount);
    expect(await readMissingFiles(tree)).toEqual({
        top: ['1 file not loaded', 'a.fake', 'b.fake', 'c.fake', 'game.fake'],
        below: [['shapes.fake', 'Needed by a.fake, b.fake, c.fake']],
    });
});

test('SymbolsTree leaves out the missing files of a listing that comes after its file closed', async () => {
    const { openFiles, file, pending } = await openGame();
    const tree = new SymbolsTree(openFiles);
    void openFiles.list(file);

    await openFiles.close(file);
    pending[0].resolve(writeListing([], { missingFiles: [shapesFile] }));
    await waitFor(5000);

    expect(await tree.getChildren()).toEqual([]);
    expect(pending).toHaveLength(1);
});

test('SymbolsTree leaves out the missing files of an older listing that comes after the newer listing', async () => {
    const { openFiles, file, pending, pick } = await openGame();
    const tree = new SymbolsTree(openFiles);
    void openFiles.list(file);
    await openFiles.open([pick('shapes.fake')]);
    await waitFor(0);
    expect(pending.map(({ fileId }) => fileId)).toEqual([1, 2, 1]);

    pending[1].resolve(writeListing([]));
    pending[2].resolve(writeListing([]));
    await waitFor(0);
    pending[0].resolve(writeListing([], { missingFiles: [shapesFile] }));
    await waitFor(0);

    expect((await readMissingFiles(tree)).top).toEqual(['game.fake', 'shapes.fake']);
});

test('SymbolsTree only drops the missing files of the file whose new listing fails', async () => {
    const { openFiles, pending, pick } = await openGame();
    const tree = new SymbolsTree(openFiles);
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    for (const { resolve } of pending) {
        resolve(writeListing([], { missingFiles: [createNotesFile(), shapesFile] }));
    }
    await waitFor(0);
    expect((await readMissingFiles(tree)).top[0]).toBe('3 files not loaded');

    const listedCount = pending.length;
    await openFiles.open([pick('third.fake')]);
    await waitFor(0);
    for (const { fileId, resolve, reject } of pending.slice(listedCount)) {
        if (fileId === 1) {
            reject(new Error('the engine crashed'));
        } else {
            resolve(writeListing([], { missingFiles: fileId === 2 ? [shapesFile] : [] }));
        }
    }
    await waitFor(5000);

    expect(await readMissingFiles(tree)).toEqual({
        top: ['1 file not loaded', 'game.fake', 'other.fake', 'third.fake'],
        below: [['shapes.fake', 'Needed by other.fake']],
    });
});

test("SymbolsTree refreshes the missing files' row after a later listing of a partial file finds another one", async () => {
    const { openFiles, file, pending } = await openGame();
    const tree = new SymbolsTree(openFiles);
    void openFiles.list(file);
    pending[0].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(1000);
    expect((await readMissingFiles(tree)).top).toEqual(['game.fake']);

    const refreshed: unknown[] = [];
    tree.onDidChangeTreeData(viewRow => refreshed.push(viewRow));
    pending[1].resolve(writeListing(['main'], { missingFiles: [shapesFile] }));
    await waitFor(0);

    expect(refreshed).toContain(undefined);
    expect((await readMissingFiles(tree)).top).toEqual(['1 file not loaded', 'game.fake']);
});

test("SymbolsTree keeps a companion apart from a missing file with the same name that isn't a companion", async () => {
    const { openFiles, pending, pick } = await openGame();
    const tree = new SymbolsTree(openFiles);
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    for (const { fileId, resolve } of pending) {
        resolve(writeListing([], { missingFiles: [{ ...createNotesFile(), isCompanion: fileId === 1 }] }));
    }
    await waitFor(0);

    expect(await readMissingFiles(tree)).toEqual({
        top: ['2 files not loaded', 'game.fake', 'other.fake'],
        below: [['game.notes', 'Needed by game.fake'], ['game.notes', 'Needed by other.fake']],
    });
});

test("missing file's tooltip has the folders of 2 open files with the same name", async () => {
    const { openFiles, file, pending, pick } = await openGame();
    const tree = new SymbolsTree(openFiles);
    await openFiles.close(file);
    // a picked file's name doesn't have the folder of its path
    const pickIn = (folder: string) => ({ ...pick('data.fake'), path: `${folder}/data.fake` });
    await openFiles.open([pickIn('first')]);
    await openFiles.open([pickIn('second')]);
    await waitFor(0);
    for (const { resolve } of pending) {
        resolve(writeListing([], { missingFiles: [createNotesFile(), shapesFile] }));
    }
    await waitFor(0);

    expect((await readMissingFiles(tree)).below).toEqual([
        ['game.notes', 'Needed by first/data.fake'],
        ['game.notes', 'Needed by second/data.fake'],
        ['shapes.fake', 'Needed by first/data.fake, second/data.fake'],
    ]);
});

test("SymbolsTree shows a file's note instead of the error's text after a listing for another file succeeds", async () => {
    const { openFiles, pending, events, pick } = await openGame();
    const tree = new SymbolsTree(openFiles);
    const [fileRow] = await tree.getChildren();
    const rows = tree.getChildren(fileRow);
    pending[0].reject(new EngineError("The engine can't list game.fake."));
    await rows;
    expect(fileRow.description).toBe("The engine can't list game.fake.");

    const refreshed: unknown[] = [];
    tree.onDidChangeTreeData(viewRow => refreshed.push(viewRow));
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    for (const { fileId, resolve } of pending.slice(1)) {
        resolve(writeListing(['main'], { note: fileId === 1 ? '1 script left' : '' }));
    }
    await waitFor(5000);

    expect(fileRow.description).toBe('1 script left');
    expect(refreshed).toContain(fileRow);
    expect(events).toEqual(['change', 'main']);
});

test.each([
    { claim: "doesn't list a file again after a failed listing when an unlinked file closes", hasLinkedFiles: false, listedCount: 0 },
    { claim: 'lists a file again after a failed listing when a linked file closes', hasLinkedFiles: true, listedCount: 1 },
])('SymbolsTree $claim', async ({ hasLinkedFiles, listedCount }) => {
    const { openFiles, pending, pick } = await openGame({ ...fakeManifest, hasLinkedFiles });
    void new SymbolsTree(openFiles);
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    for (const { fileId, resolve, reject } of pending) {
        if (fileId === 1) {
            reject(new EngineError("The engine can't list game.fake."));
        } else {
            resolve(writeListing([]));
        }
    }
    await waitFor(0);

    const before = pending.length;
    await openFiles.close(openFiles.files[1]);
    await waitFor(0);

    expect(pending.slice(before).map(({ fileId }) => fileId)).toEqual(Array(listedCount).fill(1));
});

// opens `other.fake` beside `game.fake` and types the query while the listing of `game.fake` is partial
async function searchBothFiles(query: string) {
    const game = await openGame();
    const { openFiles, pending, pick } = game;
    await openFiles.open([pick('other.fake')]);
    await waitFor(0);
    // the page lists both files after the open to pair them
    expect(pending.map(({ fileId }) => fileId)).toEqual([2, 1]);
    pending[0].resolve(writeListing(['main']));
    pending[1].resolve(writeListing(['main'], { isPartial: true }));
    await waitFor(0);

    new SymbolPicker(openFiles, {} as RowDocuments).show();
    picker.type(query);
    await waitFor(0);

    return game;
}

test("SymbolPicker isn't busy after the only file with a partial listing closed", async () => {
    const { openFiles, file } = await searchBothFiles('kind:class');
    expect(picker.items).toHaveLength(2);
    expect(picker.busy).toBe(true);

    await openFiles.close(file);

    expect(picker.items.map(({ description }) => description)).toEqual(['other.fake']);
    expect(picker.busy).toBe(false);
});

test.each([
    ['kind:class', ['game.fake']],
    // a string of the other file can have a user in the listed file
    ['"call', ['game.fake', 'other.fake']],
])('SymbolPicker searches for %s after a new listing of game.fake in %p', async (query, expected) => {
    const { openFiles, pending } = await searchBothFiles(query);
    await waitFor(1000);
    const list = spyOn(openFiles, 'list');

    pending[2].resolve(writeListing(['main', 'player']));
    await waitFor(0);

    expect(list.mock.calls.map(([{ picked }]) => picked.path)).toEqual(expected);
    expect(picker.busy).toBe(false);
});
