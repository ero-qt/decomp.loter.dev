import { formatTarget, readTokens } from '#contract/document';
import { restoreWorker, useInThreadWorker } from '#contract/in-thread-worker';
import { connectEngine } from '#contract/queue';
import { failed, ok } from '#contract/reply';
import { readRows, type Row } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { afterEach, expect, spyOn, test } from 'bun:test';
import * as unluac from 'unluac-js';
import { crashing, endless, useTestDecompiler } from './decompiler-testing';
import { files, fixture } from './fixture';
import manifest from './manifest.json' with { type: 'json' };
import { breakReads, compileSource, packGame } from './testing';

const signal = new AbortController().signal;
const compiled = await files.lua51.bytes();
const { workers, countRunningWorkers, hold, createHandlers } = useTestDecompiler();
// the bytes of a script with the functions `Timer.after` and `Timer.every`
const timer = await compileSource('shapes.luac', 'Timer = {} function Timer.after() end function Timer.every() Timer.after() end').bytes();

afterEach(restoreWorker);

async function listFile(handlers: EngineHandlers, fileId = 1) {
    const { note, isPartial, ...rows } = (await handlers.list(fileId, signal)).value!;

    return { note, isPartial, rows: readRows(rows) };
}

// lists the file until the listing is complete
async function listWhole(handlers: EngineHandlers, fileId = 1) {
    for (;;) {
        const listing = await listFile(handlers, fileId);
        if (!listing.isPartial) {
            return listing;
        }

        await Bun.sleep(5);
    }
}

async function readScript(handlers: EngineHandlers, rows: Row[], name: string, fileId = 1) {
    const { text, isPartial, targets } = (await handlers.read(fileId, rows.find(row => row.name === name)!.key, 'lua', signal)).value!;

    return { text, isPartial: isPartial === true, targets };
}

test("lua engine opens a game with a script that never ends and writes the other scripts' documents", async () => {
    const handlers = createHandlers({ waitMs: 1000 });
    const game = packGame({ 'a.lua': endless, 'b.lua': compiled, 'c.lua': 'return 1' });

    expect(await handlers.open(1, game.name, game, signal)).toEqual(ok(undefined));
    const { note, isPartial, rows } = await listFile(handlers);
    expect([note, isPartial]).toEqual(['decompiling 2 scripts…', true]);
    expect(rows.map(({ name, detail }) => [name, detail])).toEqual([['a.lua', ''], ['b.lua', ''], ['c.lua', '']]);

    expect(await readScript(handlers, rows, 'b.lua')).toMatchObject({ text: expect.stringMatching(/^local Shape = \{\}\n/), isPartial: false });
    expect(await readScript(handlers, rows, 'c.lua')).toMatchObject({ text: 'return 1\n', isPartial: false });
    expect(await readScript(handlers, rows, 'a.lua')).toMatchObject({ text: '-- a.lua is still being decompiled…\n', isPartial: true });
    expect((await listFile(handlers)).note).toBe('decompiling 1 script…');

    await handlers.close(1, signal);
});

test('lua engine lists the finished scripts with the same keys, and at the end the same rows as a game that opened complete', async () => {
    const incomplete = await (await breakReads('function first(list, key) return list[key] end')).bytes();
    const game = packGame({
        'a.lua': incomplete,
        'b.lua': timer,
        'c.lua': compiled,
        'd.lua': crashing,
        'e.lua': new Uint8Array(16 * 1024 * 1024),
        'image.png': 'an image',
    });
    const complete = createHandlers();
    await complete.open(1, game.name, game, signal);
    const whole = await listFile(complete);

    const finishTimer = hold(timer);
    const finishCompiled = hold(compiled);
    const handlers = createHandlers({ waitMs: 50 });
    await handlers.open(1, game.name, game, signal);
    const oversized = '1 script over the limit of 16 MB for all scripts not shown';
    const incompleteNote = "1 function isn't complete";
    const first = await listFile(handlers);
    expect(first.note).toBe(`decompiling 2 scripts…; ${oversized}; 1 script isn't decompiled; ${incompleteNote}`);
    expect(first.rows.map(row => row.name)).toEqual(['Resources', 'image.png', 'a.lua', 'first', 'b.lua', 'c.lua', 'd.lua']);

    finishTimer();
    finishCompiled();
    const last = await listWhole(handlers);

    expect(last).toEqual(whole);
    expect(last.note).toBe(`${oversized}; 1 script isn't decompiled; ${incompleteNote}`);
    expect(last.rows).toEqual(expect.arrayContaining(first.rows.map(row => expect.objectContaining({ key: row.key, name: row.name }))));
    expect(last.rows.length).toBe(first.rows.length + 2 + 7);
});

test('lua engine writes the document of a waiting script once the decompiler finishes it during the call', async () => {
    const handlers = createHandlers({ waitMs: 1000 });
    const finish = hold(compiled);
    const game = packGame({ 'a.lua': compiled });
    await handlers.open(1, game.name, game, signal);
    const { rows } = await listFile(handlers);
    setTimeout(finish, 20);

    expect(await readScript(handlers, rows, 'a.lua')).toMatchObject({ text: expect.stringMatching(/^local Shape = \{\}\n/), isPartial: false });
    expect((await listFile(handlers)).isPartial).toBe(false);
});

test('lua engine only stops the decompiler for the first document of a waiting script', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    hold(compiled);
    const game = packGame({ 'a.lua': endless, 'b.lua': compiled });
    await handlers.open(1, game.name, game, signal);
    const { rows } = await listFile(handlers);

    await readScript(handlers, rows, 'b.lua');
    await readScript(handlers, rows, 'a.lua');
    await readScript(handlers, rows, 'b.lua');
    await readScript(handlers, rows, 'a.lua');

    expect(workers.map(({ received }) => received.map(({ length }) => length))).toEqual([[endless.length], [compiled.length], [endless.length]]);
    await handlers.close(1, signal);
});

test('lua engine stops waiting for a script once the call that reads the document aborts and still decompiles the script', async () => {
    const handlers = createHandlers({ waitMs: 1000 });
    const finish = hold(compiled);
    const game = packGame({ 'a.lua': compiled });
    await handlers.open(1, game.name, game, signal);
    const controller = new AbortController();
    const read = handlers.read(1, 0, 'lua', controller.signal);
    const startedAt = performance.now();
    controller.abort();

    await expect(read).rejects.toThrow('aborted');
    expect(performance.now() - startedAt).toBeLessThan(500);
    finish();
    expect((await listWhole(handlers)).rows).toHaveLength(8);
});

test("lua engine describes a waiting script and finishes the call that waits for the script's document after that", async () => {
    useInThreadWorker(() => createHandlers({ waitMs: 200 }));
    const engine = connectEngine('engine.js', { timeLimitMs: 5000, cancelLimitMs: 1000, repliesDuringReads: manifest.repliesDuringReads });
    const fileId = await engine.open('game.love', packGame({ 'a.lua': endless }));
    const order: string[] = [];

    const read = engine.read(fileId, 0, 'lua').then(({ isPartial }) => order.push(`read ${isPartial}`));
    const described = engine.describe(formatTarget({ fileId, key: 0 }), 'lua').then(description => {
        order.push('describe');
        expect(description).toEqual({ text: 'a.lua', container: null, facts: [], missingFile: null });
    });
    await Promise.all([read, described]);

    expect(order).toEqual(['describe', 'read true']);
    await engine.close(fileId);
});

test('lua engine stops the decompiler for a game that closes while its scripts wait and opens the game again', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const finish = hold(compiled);
    const game = packGame({ 'a.lua': compiled, 'b.lua': compiled });
    await handlers.open(1, game.name, game, signal);
    expect(countRunningWorkers()).toBe(1);

    await handlers.close(1, signal);
    expect(countRunningWorkers()).toBe(0);

    await handlers.open(1, game.name, game, signal);
    finish();
    expect((await listWhole(handlers)).rows).toHaveLength(16);
});

test('lua engine writes the document of a waiting script at once when its game closes during the call', async () => {
    const handlers = createHandlers({ waitMs: 1000 });
    const game = packGame({ 'a.lua': endless });
    await handlers.open(1, game.name, game, signal);
    const read = handlers.read(1, 0, 'lua', signal);
    await handlers.close(1, signal);

    expect((await read).value).toMatchObject({ text: '-- a.lua is still being decompiled…\n', isPartial: false });
});

test('lua engine finishes 2 games that wait at once, each with its own scripts', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const finish = hold(compiled);
    const games = [packGame({ 'a.lua': endless, 'b.lua': timer }), packGame({ 'c.lua': compiled, 'd.lua': timer })];
    await Promise.all(games.map((game, index) => handlers.open(index + 1, game.name, game, signal)));
    const first = await listFile(handlers, 1);
    expect([first.isPartial, (await listFile(handlers, 2)).isPartial]).toEqual([true, true]);

    finish();
    const second = await listFile(handlers, 2);
    await readScript(handlers, second.rows, 'c.lua', 2);
    await readScript(handlers, second.rows, 'd.lua', 2);
    await readScript(handlers, first.rows, 'b.lua', 1);

    expect((await listFile(handlers, 1)).rows.map(row => row.name)).toEqual(['a.lua', 'b.lua', 'Timer.after', 'Timer.every']);
    expect((await listFile(handlers, 1)).note).toBe('decompiling 1 script…');
    expect((await listFile(handlers, 2)).rows.filter(({ kind }) => kind === 'resource').map(row => row.name)).toEqual(['c.lua', 'd.lua']);
    expect((await listFile(handlers, 2)).isPartial).toBe(false);
    await handlers.close(1, signal);
});

test('lua engine opens a bytecode file before the scripts of a game that still wait', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const game = packGame({ 'a.lua': endless });
    await handlers.open(1, game.name, game, signal);

    expect(await handlers.open(2, fixture.file.name, fixture.file, signal)).toEqual(ok(undefined));
    expect((await listFile(handlers, 2)).rows).toHaveLength(8);
    expect((await listFile(handlers, 1)).isPartial).toBe(true);
    await handlers.close(1, signal);
});

test('lua engine links a document and finds users in the finished scripts, and in all scripts after the last one', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const finish = hold(timer);
    const game = packGame({
        'a.lua': "require 'timer' Timer.after(1) function start() end start()",
        'b.lua': 'start()',
        'timer.lua': timer,
    });
    await handlers.open(1, game.name, game, signal);
    const { rows } = await listFile(handlers);
    const targetOf = (listed: Row[], name: string) => formatTarget({ fileId: 1, key: listed.find(row => row.name === name)!.key });
    const findUsers = async (target: string) => (await handlers.findReferences(target, 'lua', signal)).value!.map(({ user }) => user);

    // the document has the targets of its own script and function, whose call links to the function
    const early = await readScript(handlers, rows, 'a.lua');
    expect(early).toMatchObject({ isPartial: false, targets: [targetOf(rows, 'a.lua'), targetOf(rows, 'start')] });
    expect((await readScript(handlers, rows, 'b.lua')).targets).toEqual([targetOf(rows, 'b.lua')]);
    expect(await findUsers(targetOf(rows, 'start'))).toEqual([targetOf(rows, 'a.lua'), targetOf(rows, 'b.lua')]);
    expect(await findUsers(targetOf(rows, 'timer.lua'))).toEqual([targetOf(rows, 'a.lua')]);

    finish();
    const last = (await listWhole(handlers)).rows;
    const document = (await handlers.read(1, rows.find(row => row.name === 'a.lua')!.key, 'lua', signal)).value!;
    const links = readTokens(document).filter(({ flags }) => flags === 0).map(({ target }) => target);

    expect(links).toEqual([targetOf(last, 'timer.lua'), targetOf(last, 'Timer.after'), targetOf(last, 'start')]);
    expect((await readScript(handlers, last, 'b.lua')).targets).toContain(targetOf(last, 'start'));
    expect(await findUsers(targetOf(last, 'Timer.after'))).toEqual([targetOf(last, 'a.lua'), targetOf(last, 'timer.lua')]);
    expect(await findUsers(targetOf(last, 'timer.lua'))).toEqual([targetOf(last, 'a.lua')]);
});

const loadError = "The Lua engine couldn't load its decompiler: Failed to fetch";

test("lua engine keeps the scripts that wait when the decompiler doesn't load after a crash, and reads each again for its document", async () => {
    const handlers = createHandlers();
    const game = packGame({ 'a.lua': crashing, 'b.lua': compiled, 'c.lua': timer, 'd.lua': 'return 1' });
    const init = spyOn(unluac, 'init').mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error('Failed to fetch'));

    try {
        expect(await handlers.open(1, game.name, game, signal)).toEqual(ok(undefined));
        const { note, isPartial, rows } = await listFile(handlers);
        expect([note, isPartial]).toEqual(["3 scripts aren't decompiled", false]);
        expect(rows.map(({ detail }) => detail)).toEqual(['not decompiled', 'not decompiled', 'not decompiled', '']);

        init.mockRejectedValueOnce(new Error('Failed to fetch'));
        expect((await readScript(handlers, rows, 'b.lua')).text).toBe(`-- ${loadError}\n`);
        expect((await readScript(handlers, rows, 'b.lua')).text).toStartWith('local Shape = {}\n');
        expect((await readScript(handlers, rows, 'c.lua')).text).toStartWith('Timer = {}\n');
        expect((await listFile(handlers)).note).toBe("1 script isn't decompiled");
    } finally {
        init.mockRestore();
    }
});

test("lua engine writes why the decompiler didn't load into a document that waited while the decompiler loaded", async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const game = packGame({ 'a.lua': crashing, 'b.lua': compiled });
    const { promise, reject } = Promise.withResolvers<never>();
    const init = spyOn(unluac, 'init').mockResolvedValueOnce(undefined as never).mockReturnValueOnce(promise);

    try {
        await handlers.open(1, game.name, game, signal);
        const { rows } = await listFile(handlers);
        expect(await readScript(handlers, rows, 'b.lua')).toMatchObject({ isPartial: true });
        reject(new Error('Failed to fetch'));
        await listWhole(handlers);

        expect(await readScript(handlers, rows, 'b.lua')).toMatchObject({ text: `-- ${loadError}\n`, isPartial: false });
        expect(countRunningWorkers()).toBe(0);
        while ((await readScript(handlers, rows, 'b.lua')).isPartial) {
            // reads the document again like the page
        }
        expect((await readScript(handlers, rows, 'b.lua')).text).toStartWith('local Shape = {}\n');
    } finally {
        init.mockRestore();
    }
});

test("lua engine keeps a game's complete listing and links while it tries a script again and marks the document with the code", async () => {
    const handlers = createHandlers({ waitMs: 1000 });
    const game = packGame({ 'a.lua': crashing, 'b.lua': timer, 'c.lua': 'function start() end', 'd.lua': 'start()' });
    const init = spyOn(unluac, 'init').mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error('Failed to fetch'));

    try {
        await handlers.open(1, game.name, game, signal);
        const failedListing = await listFile(handlers);
        const { rows } = failedListing;
        const readMarked = async (name: string) => {
            const { text, isPartial, hasNewRows } = (await handlers.read(1, rows.find(row => row.name === name)!.key, 'lua', signal)).value!;

            return [text, isPartial, hasNewRows === true];
        };

        const finish = hold(timer);
        expect(await readMarked('b.lua')).toEqual(['-- b.lua is still being decompiled…\n', true, false]);
        expect(await listFile(handlers)).toEqual(failedListing);
        const startTarget = formatTarget({ fileId: 1, key: rows.find(row => row.name === 'start')!.key });
        expect((await readScript(handlers, rows, 'd.lua')).targets).toContain(startTarget);

        finish();
        expect(await readMarked('b.lua')).toEqual([expect.stringMatching(/^Timer = \{\}\n/), false, true]);
        const { note, isPartial, rows: lastRows } = await listFile(handlers);
        expect([note, isPartial]).toEqual(["1 script isn't decompiled", false]);
        expect(lastRows.map(row => row.name)).toEqual(['a.lua', 'b.lua', 'Timer.after', 'Timer.every', 'c.lua', 'start', 'd.lua']);
        expect((await readMarked('b.lua'))[2]).toBe(false);
    } finally {
        init.mockRestore();
    }
});

test("lua engine doesn't mark the document of a script that it tries again while the decompiler still doesn't load", async () => {
    const handlers = createHandlers();
    const game = packGame({ 'a.lua': crashing, 'b.lua': compiled });
    const init = spyOn(unluac, 'init').mockResolvedValueOnce(undefined as never).mockRejectedValue(new Error('Failed to fetch'));

    try {
        await handlers.open(1, game.name, game, signal);
        const { rows } = await listFile(handlers);
        const document = (await handlers.read(1, rows.find(row => row.name === 'b.lua')!.key, 'lua', signal)).value!;

        // 1 load for `a.lua`, 1 for `b.lua` and 1 for the document
        expect(init).toHaveBeenCalledTimes(3);
        expect([document.text, document.isPartial, document.hasNewRows]).toEqual([`-- ${loadError}\n`, false, undefined]);
    } finally {
        init.mockRestore();
    }
});

test('lua engine only decompiles a script once for 2 documents that try the script again at the same time', async () => {
    const handlers = createHandlers();
    const game = packGame({ 'a.lua': crashing, 'b.lua': compiled });
    const init = spyOn(unluac, 'init').mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error('Failed to fetch'));

    try {
        await handlers.open(1, game.name, game, signal);
        const { rows } = await listFile(handlers);
        const texts = await Promise.all([readScript(handlers, rows, 'b.lua'), readScript(handlers, rows, 'b.lua')]);

        expect(texts.map(({ text }) => text.split('\n')[0])).toEqual(['local Shape = {}', 'local Shape = {}']);
        expect(workers.map(({ received }) => received.length)).toEqual([1, 0, 1]);
    } finally {
        init.mockRestore();
    }
});

test("lua engine refuses a game that opens while the decompiler doesn't load and writes the reason for the game that waits", async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const { promise, reject } = Promise.withResolvers<never>();
    const init = spyOn(unluac, 'init').mockResolvedValueOnce(undefined as never).mockReturnValueOnce(promise);

    try {
        const first = packGame({ 'a.lua': crashing, 'b.lua': compiled });
        await handlers.open(1, first.name, first, signal);
        const second = packGame({ 'c.lua': timer, 'd.lua': 'return 1' });
        const opened = handlers.open(2, second.name, second, signal);
        setTimeout(() => reject(new Error('Failed to fetch')), 20);

        expect(await opened).toEqual(failed(loadError));
        expect(await handlers.list(2, signal)).toEqual(failed("The Lua engine doesn't have an open file with the id 2."));
        expect((await listWhole(handlers)).note).toBe("2 scripts aren't decompiled");
        expect(countRunningWorkers()).toBe(0);
    } finally {
        init.mockRestore();
    }
});

test('lua engine drops the scripts of a game whose open aborts during the wait and goes on with the other game', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const finish = hold(compiled);
    const first = packGame({ 'a.lua': compiled });
    await handlers.open(1, first.name, first, signal);
    const controller = new AbortController();
    const second = packGame({ 'b.lua': endless, 'c.lua': timer });
    const opened = handlers.open(2, second.name, second, controller.signal);
    setTimeout(() => controller.abort(), 5);

    await expect(opened).rejects.toThrow(/canceled|aborted/);
    finish();
    expect((await listWhole(handlers)).rows).toHaveLength(8);
    expect(workers.flatMap(({ received }) => received.map(({ length }) => length))).toEqual([compiled.length]);
});

test('lua engine writes the comment of a waiting script on 1 line and lists the strings of the finished scripts', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const finish = hold(compiled);
    const game = packGame({ 'a\n"b".lua': compiled, 'c.lua': "return 'text'" });
    await handlers.open(1, game.name, game, signal);
    const { rows } = await listFile(handlers);
    const readStrings = async () => (await handlers.listStrings(1, signal)).value!.map(({ text }) => text);

    expect((await readScript(handlers, rows, 'a\n"b".lua')).text).toBe('-- a "b".lua is still being decompiled…\n');
    expect(await readStrings()).toEqual(['text']);

    finish();
    await listWhole(handlers);
    expect((await readStrings()).length).toBeGreaterThan(1);
});

test('lua engine tells 2 scripts apart that only differ in the extension or the case of their names', async () => {
    const handlers = createHandlers({ waitMs: 20 });
    const finish = hold(compiled);
    const game = packGame({ 'A.lua': timer, 'a.lua': endless, 'a.luac': compiled });
    await handlers.open(1, game.name, game, signal);
    const { rows } = await listFile(handlers);
    const keys = rows.filter(({ kind }) => kind === 'resource').map(({ key }) => key);
    const read = async (key: number) => (await handlers.read(1, key, 'lua', signal)).value!.text.split('\n')[0];
    finish();

    expect(rows.filter(({ kind }) => kind === 'resource').map(({ name }) => name)).toEqual(['A.lua', 'a.lua', 'a.lua']);
    expect(await read(keys[2])).toBe('local Shape = {}');
    expect(await read(keys[0])).toBe('Timer = {}');
    expect(await read(keys[1])).toBe('-- a.lua is still being decompiled…');
    await handlers.close(1, signal);
});

test('lua engine keeps every key and only lists a function after its script when many documents are read at once', async () => {
    const handlers = createHandlers({ waitMs: 1 });
    const names = Array.from({ length: 30 }, (_, index) => `${index}.lua`);
    const game = packGame(Object.fromEntries(names.map((name, index) => [name, [compiled, timer, crashing][index % 3]])));
    await handlers.open(1, game.name, game, signal);
    const { rows } = await listFile(handlers);
    const listings = [rows];

    await Promise.all(names.map(async (name, index) => {
        for (;;) {
            const { text, isPartial } = await readScript(handlers, rows, name);
            listings.push((await listFile(handlers)).rows);
            if (!isPartial) {
                expect(text).toStartWith(['local Shape = {}\n', 'Timer = {}\n', `-- The decompiler crashed on ${name}.\n`][index % 3]);
                return;
            }
        }
    }));

    const last = await listFile(handlers);
    const namesByKey = new Map(last.rows.map(({ key, name }) => [key, name]));
    expect([last.isPartial, last.note]).toEqual([false, "10 scripts aren't decompiled"]);
    expect(namesByKey.size).toBe(last.rows.length);
    for (const listing of listings) {
        expect(listing.filter(({ key, name }) => namesByKey.get(key) !== name)).toEqual([]);
    }
});
