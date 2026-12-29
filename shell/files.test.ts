import { type Document, writeTokens } from '#contract/document';
import type { Listing, StringUse } from '#contract/engine';
import { fakeManifest } from '#contract/fake';
import { EngineError } from '#contract/reply';
import { type Row, writeRows } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from 'bun:test';
import type { QuickPickItem } from 'vscode';
import type { RowDocuments } from './documents';
import type { SiteEngine } from './engines';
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

mock.module('./api', () => ({
    vscode: {
        EventEmitter: FakeEmitter,
        SymbolInformation: class {},
        ThemeIcon: class {},
        TreeItem: class {
            constructor(readonly label: string) {}
        },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1 },
        window: { createQuickPick: () => (picker = new FakeQuickPick()) },
        workspace: { openTextDocument: async () => undefined },
    },
}));
mock.module('./icons', () => ({ drawIcon: () => undefined }));
const { OpenFiles } = await import('./files');
const { SymbolPicker } = await import('./symbol-picker');
const { SymbolsTree } = await import('./tree');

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
 * Opens `game.fake` in an engine whose `list` calls wait in `pending` until the test settles them. Collects the events
 * of the open files: `change`, or the row names or the error's text of a listing after a partial listing.
 */
async function openGame(manifest = fakeManifest) {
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
    const openFiles = new OpenFiles([{ manifest, engine } as unknown as SiteEngine]);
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
