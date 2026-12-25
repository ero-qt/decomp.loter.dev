import { failed, ok } from '#contract/reply';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { fixture, games } from './fixture';
import { createGameMakerHandlers } from './handlers';
import { loadTestRuntime } from './testing';

await loadTestRuntime();

const signal = new AbortController().signal;

test("gamemaker engine keeps each open game's rows apart and refuses a closed game", async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    const countRows = async (fileId: number) => readRows((await handlers.list(fileId, signal)).value!).length;

    await Promise.all([handlers.open(1, 'first.win', games.studio1, signal), handlers.open(2, 'second.win', games.studio2, signal)]);

    expect([await countRows(1), await countRows(2)]).toEqual([14, 25]);

    const refusal = failed("The GameMaker engine doesn't have an open file with the id 1.");

    expect(await handlers.close(1, signal)).toEqual(ok(undefined));
    expect(await handlers.close(1, signal)).toEqual(refusal);
    expect(await handlers.list(1, signal)).toEqual(refusal);
    expect(await handlers.read(1, 0, 'gml', signal)).toEqual(refusal);
    expect(await handlers.listStrings(1, signal)).toEqual(refusal);
    expect(await handlers.provide(1, fixture.file.name, fixture.file, signal)).toEqual(refusal);
    expect(await countRows(2)).toBe(25);
    expect(await handlers.open(1, 'first.win', games.studio1, signal)).toEqual(ok(undefined));
});

test('gamemaker engine refuses the second of 2 games that open under the same id at once and keeps the first', async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);

    const opened = await Promise.all([handlers.open(1, 'first.win', games.studio1, signal), handlers.open(1, 'second.win', games.studio2, signal)]);

    expect(opened).toEqual([ok(undefined), failed('The GameMaker engine already has an open file with the id 1.')]);
    expect(readRows((await handlers.list(1, signal)).value!)).toHaveLength(14);
});

test('gamemaker engine shows where the code is for a native game whose bytecode chunks are empty', async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    const chunks = ['CODE', 'VARI', 'FUNC'].flatMap(name => [name, new Uint32Array(1)]);
    const bytes = await new Blob([games.native, ...chunks]).bytes();
    new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);

    expect(await handlers.open(1, 'data.win', new File([bytes], 'data.win'), signal)).toEqual(ok(undefined));
    expect((await handlers.list(1, signal)).value!.note).toBe("compiled to native code, which is in the game's .exe or .so file");
});

test("gamemaker engine refuses other files, every row's document, an unknown key and an unknown view", async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    await handlers.open(1, 'data.win', games.studio1, signal);

    expect(await handlers.provide(1, 'other.win', games.studio2, signal)).toEqual(failed("The GameMaker engine doesn't take other files."));
    expect(await handlers.read(1, 2, 'gml', signal)).toEqual(failed("Create doesn't have its own document."));
    expect(await handlers.read(1, 14, 'gml', signal)).toEqual(failed("data.win doesn't have a symbol with the key 14."));
    expect(await handlers.read(1, 0, 'bytecode', signal)).toEqual(failed("The GameMaker engine doesn't have the view bytecode."));
});

test("gamemaker engine refuses a game when its runtime doesn't load and loads the runtime with the next game", async () => {
    let failures = 1;
    const handlers = createGameMakerHandlers(async () => {
        if (failures-- > 0) {
            throw new Error('Failed to fetch dynamically imported module.');
        }

        return loadTestRuntime();
    });

    expect(await handlers.claims('data.win', games.studio2, signal)).toEqual(ok(true));
    expect(await handlers.open(1, 'data.win', games.studio2, signal)).toEqual(
        failed("The GameMaker engine couldn't load its runtime: Failed to fetch dynamically imported module."),
    );
    expect(await handlers.open(2, 'data.win', games.studio2, signal)).toEqual(ok(undefined));
});
