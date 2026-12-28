import { formatTarget } from '#contract/document';
import { failed, ok } from '#contract/reply';
import { readRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { afterEach, expect, spyOn, test } from 'bun:test';
import * as unluac from 'unluac-js';
import { InThreadPartWorker } from '../shared/part-testing';
import { zipFile } from '../shared/zip-testing';
import { loadDecompiler } from './decompiler';
import { files, fixture } from './fixture';
import { createLuaHandlers } from './handlers';
import { compileSource, packGame, startInThreadDecompiler } from './testing';

const signal = new AbortController().signal;
const compiled = await files.lua51.bytes();
// the bytecode that the decompiler crashes on and the bytecode that it never finishes
const crashing = await compileSource('shapes.luac', 'crash()').bytes();
const endless = await compileSource('shapes.luac', 'endless(1)').bytes();
const broken = await fixture.broken.bytes();
const { decompileRich } = unluac;
const decompile = spyOn(unluac, 'decompileRich');
let workers: InThreadPartWorker[] = [];

function isSame(first: Parameters<typeof decompileRich>[0], second: Uint8Array): boolean {
    return Buffer.from(first as Uint8Array).equals(second);
}

// creates the engine with the decompiler in the test's thread, which crashes on `crashing` and never finishes `endless`
function createHandlers(scriptLimitMs?: number, fileLimitMs?: number): EngineHandlers {
    decompile.mockImplementation((bytes, options) => {
        if (isSame(bytes, crashing)) {
            return Promise.reject(new WebAssembly.RuntimeError('Out of bounds memory access'));
        }

        return isSame(bytes, endless) ? new Promise(() => {}) : decompileRich(bytes, options);
    });

    return createLuaHandlers(() => {
        const worker = new InThreadPartWorker(loadDecompiler);
        workers.push(worker);

        return worker as unknown as Worker;
    }, scriptLimitMs, fileLimitMs);
}

function countRunningWorkers(): number {
    return workers.filter(({ isStopped }) => !isStopped).length;
}

// opens the file as file 1 and returns its note, its rows and the text of each script
async function readScripts(handlers: EngineHandlers, file: File) {
    expect(await handlers.open(1, file.name, file, signal)).toEqual(ok(undefined));
    const { note, ...listing } = (await handlers.list(1, signal)).value!;
    const rows = readRows(listing);
    const scripts: Record<string, string> = {};
    for (const { name, key } of rows.filter(({ flags }) => flags !== 0)) {
        scripts[name] = (await handlers.read(1, key, 'lua', signal)).value!.text;
    }

    return { note, rows, scripts };
}

afterEach(() => {
    expect(countRunningWorkers()).toBe(0);
    workers = [];
    decompile.mockReset();
});

test('lua engine keeps a script that crashes the decompiler as a row whose document says what happened', async () => {
    const { note, rows, scripts } = await readScripts(createHandlers(), packGame({ 'libs/player.luac': crashing, 'main.lua': compiled }));

    expect(note).toBe("1 script isn't decompiled");
    expect(rows.slice(0, 3).map(({ kind, name, detail }) => [kind, name, detail])).toEqual([
        ['folder', 'libs', ''],
        ['resource', 'player.lua', 'not decompiled'],
        ['resource', 'main.lua', ''],
    ]);
    expect(rows.filter(({ kind }) => kind === 'function')).toHaveLength(7);
    expect(scripts['player.lua']).toBe('-- The decompiler crashed on player.lua.\n');
    expect(scripts['main.lua']).toStartWith('local Shape = {}\n');
});

test('lua engine keeps the code of the other scripts when the decompiler never finishes a script', async () => {
    const game = packGame({ 'a.lua': endless, 'b.lua': compiled, 'c.lua': endless, 'd.lua': 'return 1' });
    const { note, scripts } = await readScripts(createHandlers(500), game);

    expect(note).toBe("2 scripts aren't decompiled");
    expect(scripts).toEqual({
        'a.lua': "-- The decompiler didn't finish a.lua within 2 minutes.\n",
        'b.lua': expect.stringMatching(/^local Shape = \{\}\n/),
        'c.lua': "-- The decompiler didn't finish c.lua within 2 minutes.\n",
        'd.lua': 'return 1\n',
    });
});

test("lua engine opens an archive before the page's time limit when the decompiler never finishes several scripts", async () => {
    const game = packGame({ 'a.lua': endless, 'b.lua': endless, 'c.lua': 'return 1' });
    const { note, scripts } = await readScripts(createHandlers(undefined, 50), game);

    expect(note).toBe("2 scripts aren't decompiled");
    expect(scripts).toEqual({
        'a.lua': "-- The decompiler didn't finish a.lua within 2 minutes.\n",
        'b.lua': "-- The decompiler didn't finish b.lua within 2 minutes.\n",
        'c.lua': 'return 1\n',
    });
    expect(workers).toHaveLength(1);
});

test('lua engine keeps the scripts that the decompiler or the zip reader refuses with the reason in their documents', async () => {
    const bytes = Buffer.from('return 1');
    const zip = zipFile([
        { name: 'broken.luac', bytes: broken },
        { name: 'encrypted.lua', bytes, flags: 1 },
        { name: 'libs/lzma.lua', bytes, method: 14 },
        { name: 'short.lua', bytes, size: 1 },
    ]);
    const { note, scripts } = await readScripts(createHandlers(), new File([zip], 'game.love'));

    expect(note).toBe("4 scripts aren't decompiled");
    expect(scripts).toEqual({
        'broken.lua': expect.stringMatching(/^-- The decompiler can't read broken\.lua: unexpected end of input at offset .+\n$/),
        'encrypted.lua': "-- The decompiler can't read encrypted.lua: encrypted.lua is encrypted.\n",
        'lzma.lua': "-- The decompiler can't read lzma.lua: libs/lzma.lua uses the compression method 14, which the engine can't read.\n",
        'short.lua': "-- The decompiler can't read short.lua: The zip file is damaged.\n",
    });
});

test('lua engine writes the reason on 1 line of the comment when the error or the name has more lines', async () => {
    const handlers = createHandlers();
    decompile.mockImplementation(() => Promise.reject(new unluac.UnluacError('test', 'first\r\nsecond\rthird\n')));
    const { scripts } = await readScripts(handlers, packGame({ 'a\nb.lua': compiled }));

    expect(Object.values(scripts)).toEqual(["-- The decompiler can't read a b.lua: first second third \n"]);
});

test("lua engine keeps the keys of the scripts after a damaged script whose size in the zip file isn't the script's", async () => {
    const zip = zipFile([
        { name: 'a.lua', bytes: Buffer.from('return 1'), flags: 1, size: 0xffffffff },
        { name: 'b.lua', bytes: Buffer.from('return 2') },
    ]);
    const { rows, scripts } = await readScripts(createHandlers(), new File([zip], 'game.love'));

    expect(rows.map(({ key }) => key)).toEqual([0, 1]);
    expect(scripts['b.lua']).toBe('return 2\n');
});

test('lua engine describes a script without its code by its name and finds the scripts that require it', async () => {
    const handlers = createHandlers();
    const { rows } = await readScripts(handlers, packGame({ 'main.lua': "require 'player'", 'player.lua': crashing }));
    const target = formatTarget({ fileId: 1, key: rows[1].key });

    expect((await handlers.read(1, rows[0].key, 'lua', signal)).value!.targets).toContain(target);
    expect(await handlers.describe(target, 'lua', signal)).toEqual(ok({ text: 'player.lua', container: null, facts: [], missingFile: null }));
    expect((await handlers.findReferences(target, 'lua', signal)).value).toHaveLength(1);
    expect((await handlers.listStrings(1, signal)).value!.map(({ text }) => text)).toEqual(['player']);
});

test('lua engine writes the scripts over the limit, then the scripts without code, then the functions with an error in the note', async () => {
    const damaged = (await compileSource('shapes-jit.luac', 'function first(list, key) return list[key] end').bytes()).toHex();
    const incomplete = Uint8Array.fromHex(damaged.replaceAll('38020100', '3b020100'));
    const game = packGame({ 'a.lua': incomplete, 'b.lua': crashing, 'c.lua': new Uint8Array(16 * 1024 * 1024) });

    expect((await readScripts(createHandlers(), game)).note)
        .toBe("1 script over the limit of 16 MB for all scripts not shown; 1 script isn't decompiled; 1 function isn't complete");
});

for (const { problem, bytes, refusal } of [
    { problem: 'crashes the decompiler', bytes: crashing, refusal: 'The decompiler crashed on shapes.luac.' },
    { problem: 'takes longer than the time limit', bytes: endless, refusal: "The decompiler didn't finish shapes.luac within 2 minutes." },
]) {
    test(`lua engine refuses a single file that ${problem} and keeps the other open files`, async () => {
        const handlers = createHandlers(500);
        await handlers.open(1, fixture.file.name, fixture.file, signal);

        expect(await handlers.open(2, 'shapes.luac', new File([bytes], 'shapes.luac'), signal)).toEqual(failed(refusal));
        expect((await handlers.read(1, 0, 'lua', signal)).value!.text).toStartWith('local Shape = {}\n');
        expect(await handlers.open(3, fixture.file.name, fixture.file, signal)).toEqual(ok(undefined));
    });
}

test("lua engine starts 1 worker for all compiled scripts of an archive and doesn't start one for plain source", async () => {
    const handlers = createHandlers();
    await readScripts(handlers, packGame({ 'main.lua': 'return 1', 'other.lua': 'return 2' }));

    expect(workers).toHaveLength(0);

    await readScripts(handlers, packGame({ 'a.lua': compiled, 'b.lua': 'return 1', 'c.lua': compiled, 'd.lua': compiled }));

    expect(workers).toHaveLength(1);
});

for (const { kind, file } of [
    { kind: 'an archive', file: packGame({ 'a.lua': endless, 'b.lua': endless }) },
    { kind: 'a single file', file: new File([endless], 'endless.luac') },
]) {
    test(`lua engine stops the decompiler once the call that opens ${kind} aborts`, async () => {
        const handlers = createHandlers();
        const controller = new AbortController();
        const opened = handlers.open(1, file.name, file, controller.signal);
        setTimeout(() => controller.abort(), 30);

        await expect(opened).rejects.toThrow('canceled');
        expect(workers).toHaveLength(1);
        expect(countRunningWorkers()).toBe(0);
        expect(await handlers.list(1, signal)).toEqual(failed("The Lua engine doesn't have an open file with the id 1."));
    });
}

test("lua engine doesn't start the decompiler when the call aborts while the engine reads the last script", async () => {
    const handlers = createHandlers();
    const controller = new AbortController();
    const { DecompressionStream } = globalThis;
    globalThis.DecompressionStream = class extends DecompressionStream {
        constructor(format: CompressionFormat) {
            super(format);
            controller.abort();
        }
    };

    try {
        await expect(handlers.open(1, 'game.love', packGame({ 'main.lua': compiled }), controller.signal)).rejects.toThrow('aborted');
        expect(workers).toHaveLength(0);
    } finally {
        globalThis.DecompressionStream = DecompressionStream;
    }
});

test('lua engine stops the decompiler for a file that closes while the file opens again', async () => {
    const handlers = createHandlers();
    await handlers.open(1, fixture.file.name, fixture.file, signal);
    const opened = handlers.open(1, 'endless.luac', new File([endless], 'endless.luac'), signal);
    setTimeout(() => handlers.close(1, signal), 30);

    await expect(opened).rejects.toThrow('canceled');
    expect(countRunningWorkers()).toBe(0);
});

test('lua engine opens a file while the call that opens another file aborts', async () => {
    const handlers = createHandlers();
    const controller = new AbortController();
    const aborted = handlers.open(1, 'endless.luac', new File([endless], 'endless.luac'), controller.signal);
    const opened = handlers.open(2, 'game.love', packGame({ 'a.lua': compiled, 'b.lua': crashing }), signal);
    setTimeout(() => controller.abort(), 30);

    await expect(aborted).rejects.toThrow('canceled');
    expect(await opened).toEqual(ok(undefined));
    expect((await handlers.list(2, signal)).value!.note).toBe("1 script isn't decompiled");
});

test("lua engine opens an archive again after the decompiler didn't load for the script after a crash", async () => {
    const handlers = createHandlers();
    const game = packGame({ 'a.lua': crashing, 'b.lua': compiled, 'c.lua': 'return 1' });
    const init = spyOn(unluac, 'init').mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new Error('Failed to fetch'));

    try {
        expect(await handlers.open(1, game.name, game, signal)).toEqual(failed("The Lua engine couldn't load its decompiler: Failed to fetch"));
        expect(countRunningWorkers()).toBe(0);
        expect((await readScripts(handlers, game)).note).toBe("1 script isn't decompiled");
    } finally {
        init.mockRestore();
    }
});

test('lua engine opens an archive with any byte of its zip file changed or refuses the archive', async () => {
    const handlers = createLuaHandlers(startInThreadDecompiler);
    decompile.mockImplementation(decompileRich);
    const bytes = await packGame({ 'a.lua': 'return 1', 'libs/b.luac': compiled }).bytes();

    for (let index = 0; index < bytes.length; index++) {
        const damaged = bytes.slice();
        damaged[index] ^= 0xff;
        if ((await handlers.open(1, 'game.love', new File([damaged], 'game.love'), signal)).error !== undefined) {
            continue;
        }

        for (const { key, detail } of readRows((await handlers.list(1, signal)).value!).filter(({ flags }) => flags !== 0)) {
            const { text } = (await handlers.read(1, key, 'lua', signal)).value!;

            expect(/^-- The decompiler .+\n$/.test(text)).toBe(detail === 'not decompiled');
        }
    }
}, 60000);
