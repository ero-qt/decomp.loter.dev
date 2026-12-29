import { failed, ok } from '#contract/reply';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { files, fixture } from './fixture';
import { createLuaHandlers } from './handlers';
import { packGame, startDecompiler } from './testing';

const signal = new AbortController().signal;

test("lua engine keeps each open file's rows apart and refuses a closed file", async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const readScript = async (fileId: number) => readRows((await handlers.list(fileId, signal)).value!)[0].name;

    await Promise.all([
        handlers.open(1, 'first.luac', files.lua51Stripped, signal),
        handlers.open(2, 'second.luac', files.luajitStripped, signal),
    ]);

    expect([await readScript(1), await readScript(2)]).toEqual(['first.lua', 'second.lua']);

    const refusal = failed("The Lua engine doesn't have an open file with the id 1.");

    expect(await handlers.close(1, signal)).toEqual(ok(undefined));
    expect(await handlers.close(1, signal)).toEqual(refusal);
    expect(await handlers.list(1, signal)).toEqual(refusal);
    expect(await handlers.read(1, 0, 'lua', signal)).toEqual(refusal);
    expect(await handlers.listStrings(1, signal)).toEqual(refusal);
    expect(await handlers.provide(1, fixture.file.name, fixture.file, signal)).toEqual(refusal);
    expect(await readScript(2)).toBe('second.lua');
});

test("lua engine refuses other files, a function's own document, an unknown key and an unknown view", async () => {
    const handlers = createLuaHandlers(startDecompiler);
    await handlers.open(1, fixture.file.name, fixture.file, signal);

    expect(await handlers.provide(1, 'other.lua', fixture.foreign, signal)).toEqual(failed("The Lua engine doesn't take other files."));
    expect(await handlers.read(1, 1, 'lua', signal)).toEqual(failed("multiply doesn't have its own document."));
    expect(await handlers.read(1, 8, 'lua', signal)).toEqual(failed("shapes.luac doesn't have a symbol with the key 8."));
    expect(await handlers.read(1, 0, 'bytecode', signal)).toEqual(failed("The Lua engine doesn't have the view bytecode."));
});

test("lua engine refuses a document for an archive's section, a file in the section and a folder", async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const game = packGame({ 'libs/class.lua': 'return 1', 'images/player.png': 'an image' });
    await handlers.open(1, game.name, game, signal);

    expect(await handlers.read(1, 0, 'lua', signal)).toEqual(failed("Resources doesn't have its own document."));
    expect(await handlers.read(1, 1, 'lua', signal)).toEqual(failed("images/player.png doesn't have its own document."));
    expect(await handlers.read(1, 2, 'lua', signal)).toEqual(failed("libs doesn't have its own document."));
});
