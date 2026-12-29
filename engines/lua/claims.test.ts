import { failed, ok, type Reply } from '#contract/reply';
import { expect, spyOn, test } from 'bun:test';
import * as unluac from 'unluac-js';
import { files, fixture } from './fixture';
import { createLuaHandlers } from './handlers';
import { packGame, startInThreadDecompiler, useLuaEngine } from './testing';

const connect = useLuaEngine();

// opens the files one after the other in the same handlers, because a refused file mustn't break the next file
async function openFiles(...opened: File[]): Promise<Reply<void>[]> {
    const handlers = createLuaHandlers(startInThreadDecompiler);
    const replies: Reply<void>[] = [];
    for (const [index, file] of opened.entries()) {
        replies.push(await handlers.open(index + 1, file.name, file, new AbortController().signal));
    }

    return replies;
}

test('lua engine claims the bytecode of Lua and LuaJIT under any name by its magic', async () => {
    const engine = connect();

    for (const file of Object.values(files)) {
        expect([file.name, await engine.claims('data.bin', file)]).toEqual([file.name, true]);
    }
});

test("lua engine doesn't claim a Lua source, an empty file or a file shorter than the magic", async () => {
    const engine = connect();

    expect(await engine.claims('shapes.luac', fixture.foreign)).toBe(false);
    expect(await engine.claims('empty.luac', new File([], 'empty.luac'))).toBe(false);
    expect(await engine.claims('short.luac', fixture.file.slice(0, 3))).toBe(false);
});

test('lua engine claims a zip file with the extension .love in any case and no other zip file', async () => {
    const engine = connect();
    const game = packGame({ 'main.lua': 'return 1\n' });

    expect(await engine.claims('game.love', game)).toBe(true);
    expect(await engine.claims('GAME.Love', game)).toBe(true);
    expect(await engine.claims('game.zip', game)).toBe(false);
    expect(await engine.claims('game.love.zip', game)).toBe(false);
});

test("lua engine doesn't claim a file with the extension .love that isn't a zip file, except for bytecode", async () => {
    const engine = connect();

    expect(await engine.claims('game.love', fixture.foreign)).toBe(false);
    expect(await engine.claims('game.love', new File([], 'game.love'))).toBe(false);
    expect(await engine.claims('game.love', fixture.file)).toBe(true);
});

test('lua engine refuses a damaged file and opens the next one', async () => {
    const [damaged, next] = await openFiles(fixture.broken, fixture.file);

    expect(damaged.error).toStartWith("The engine can't read broken.luac: unexpected end of input at offset ");
    expect(next).toEqual(ok(undefined));
});

test("lua engine refuses the bytecode of a Lua version that the decompiler doesn't read", async () => {
    const bytes = await fixture.file.bytes();
    // the byte after the magic is the version, like 0x50 for Lua 5.0
    bytes[4] = 0x50;

    expect(await openFiles(new File([bytes], 'old.luac'))).toEqual([
        failed("The engine can't read old.luac: unsupported Lua version byte 0x50"),
    ]);
});

test('lua engine refuses a file over 16 MB before it reads the file', async () => {
    const bytes = () => Promise.reject(new Error('The engine read the file.'));
    const huge = { name: 'huge.luac', size: 16 * 1024 * 1024 + 1, bytes } as unknown as File;

    expect(await openFiles(huge)).toEqual([failed("huge.luac has more than 16 MB, which the engine can't open.")]);
});

test('lua engine opens a file of exactly 16 MB', async () => {
    const largest = { name: 'largest.luac', size: 16 * 1024 * 1024, bytes: () => fixture.file.bytes() } as unknown as File;

    expect(await openFiles(largest)).toEqual([ok(undefined)]);
});

test('lua engine refuses an archive over 512 MB before it reads the archive', async () => {
    const bytes = () => Promise.reject(new Error('The engine read the file.'));
    const slice = () => new Blob([Uint8Array.from([0x50, 0x4b, 0x03, 0x04])]);
    const huge = { name: 'huge.love', size: 512 * 1024 * 1024 + 1, slice, bytes } as unknown as File;

    expect(await openFiles(huge)).toEqual([failed("huge.love has more than 512 MB, which the engine can't open.")]);
});

test("lua engine refuses a file when the decompiler doesn't load and loads the decompiler again for the next file", async () => {
    const init = spyOn(unluac, 'init').mockRejectedValueOnce(new Error('503 Service Unavailable'));

    try {
        expect(await openFiles(fixture.file, fixture.file)).toEqual([
            failed("The Lua engine couldn't load its decompiler: 503 Service Unavailable"),
            ok(undefined),
        ]);
        // leaves out the calls without a URL because unluac-js calls `init` without a URL in each decompile
        expect(init.mock.calls.filter(([url]) => url !== undefined)).toHaveLength(2);
    } finally {
        init.mockRestore();
    }
});
