import { formatTarget } from '#contract/document';
import { failed, ok } from '#contract/reply';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { changeSettings } from '../shared/testing';
import { fixture, games } from './fixture';
import { createGameMakerHandlers } from './handlers';
import { breakFirstCode, loadTestRuntime, settings } from './testing';

await loadTestRuntime();

const signal = new AbortController().signal;

type Handlers = ReturnType<typeof createGameMakerHandlers>;

// finds the key of the first row with the name in an open game
async function findKey(handlers: Handlers, name: string, fileId = 1): Promise<number> {
    return readRows((await handlers.list(fileId, signal)).value!).find(row => row.name === name)!.key;
}

test("gamemaker engine keeps each open game's rows apart and refuses a closed game", async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    const countRows = async (fileId: number) => readRows((await handlers.list(fileId, signal)).value!).length;

    await Promise.all([handlers.open(1, 'first.win', games.studio1, signal), handlers.open(2, 'second.win', games.studio2, signal)]);

    expect([await countRows(1), await countRows(2)]).toEqual([29, 57]);

    const refusal = failed("The GameMaker engine doesn't have an open file with the id 1.");

    expect(await handlers.close(1, signal)).toEqual(ok(undefined));
    expect(await handlers.close(1, signal)).toEqual(refusal);
    expect(await handlers.list(1, signal)).toEqual(refusal);
    expect(await handlers.read(1, 0, 'gml', signal)).toEqual(refusal);
    expect(await handlers.listStrings(1, signal)).toEqual(refusal);
    expect(await handlers.provide(1, fixture.file.name, fixture.file, signal)).toEqual(refusal);
    expect(await countRows(2)).toBe(57);
    expect(await handlers.open(1, 'first.win', games.studio1, signal)).toEqual(ok(undefined));
});

test('gamemaker engine refuses the second of 2 games that open under the same id at once and keeps the first', async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);

    const opened = await Promise.all([handlers.open(1, 'first.win', games.studio1, signal), handlers.open(1, 'second.win', games.studio2, signal)]);

    expect(opened).toEqual([ok(undefined), failed('The GameMaker engine already has an open file with the id 1.')]);
    expect(readRows((await handlers.list(1, signal)).value!)).toHaveLength(29);
});

test('gamemaker engine shows where the code is for a native game whose bytecode chunks are empty', async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    const chunks = ['CODE', 'VARI', 'FUNC'].flatMap(name => [name, new Uint32Array(1)]);
    const bytes = await new Blob([games.native, ...chunks]).bytes();
    new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);

    expect(await handlers.open(1, 'data.win', new File([bytes], 'data.win'), signal)).toEqual(ok(undefined));
    expect((await handlers.list(1, signal)).value!.note).toBe("compiled to native code, which is in the game's .exe or .so file");
});

test("gamemaker engine refuses other files, the document of an object, an unknown key and an unknown view", async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    await handlers.open(1, 'data.win', games.studio1, signal);
    const objectKey = await findKey(handlers, 'obj_player');

    expect(await handlers.provide(1, 'other.win', games.studio2, signal)).toEqual(failed("The GameMaker engine doesn't take other files."));
    expect(await handlers.read(1, objectKey, 'gml', signal)).toEqual(failed("obj_player doesn't have its own document."));
    expect(await handlers.read(1, 31, 'gml', signal)).toEqual(failed("data.win doesn't have a symbol with the key 31."));
    expect(await handlers.read(1, 0, 'bytecode', signal)).toEqual(failed("The GameMaker engine doesn't have the view bytecode."));
});

test("gamemaker engine refuses the document of code that doesn't decompile and writes the next document", async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    await handlers.open(1, 'opcode.win', new File([await breakFirstCode(games.studio1)], 'opcode.win'), signal);

    const [createKey, stepKey] = [await findKey(handlers, 'Create'), await findKey(handlers, 'Step')];

    expect(await handlers.read(1, createKey, 'gml', signal)).toEqual(failed("The engine can't write the GML of gml_Object_obj_player_Create_0."));
    expect((await handlers.read(1, stepKey, 'gml', signal)).value!.text).toContain('if (keyboard_check(vk_left))');
});

test('gamemaker engine refuses the document of a function row, whose text is in the document of the row above', async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    await handlers.open(1, 'data.win', games.studio2, signal);
    const key = await findKey(handlers, 'take_hit');

    expect(await handlers.read(1, key, 'gml', signal)).toEqual(failed("take_hit doesn't have its own document."));
});

test("gamemaker engine resolves a row and doesn't resolve a global variable that 2 code entries set", async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    await handlers.open(1, 'data.win', games.studio2, signal);
    const target = formatTarget({ fileId: 1, key: await findKey(handlers, 'global.lives_left') });

    expect(await handlers.resolve(target, signal)).toEqual(ok(target));
    expect(await handlers.resolve('|1:global.jumps', signal)).toEqual(ok(null));
});

test('gamemaker engine writes a document that the page read before it closed the game and refuses the next one', async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    await handlers.open(1, 'data.win', games.studio1, signal);
    const key = await findKey(handlers, 'Create');

    const [first, same, closed, next] = await Promise.all([
        handlers.read(1, key, 'gml', signal),
        handlers.read(1, key, 'gml', signal),
        handlers.close(1, signal),
        handlers.read(1, key, 'gml', signal),
    ]);

    expect(first.value!.text).toBe('hp = 20;\nsteps = 0;\n');
    expect(same).toEqual(first);
    expect(closed).toEqual(ok(undefined));
    expect(next).toEqual(failed("The GameMaker engine doesn't have an open file with the id 1."));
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

test("changed settings don't load the runtime, apply to the first game and end with the handlers that got them", async () => {
    let loadCount = 0;
    const createHandlers = () => createGameMakerHandlers(() => {
        loadCount++;

        return loadTestRuntime();
    });
    const readStep = async (handlers: Handlers) => {
        await handlers.open(1, 'data.win', games.studio1, signal);

        return (await handlers.read(1, await findKey(handlers, 'Step'), 'gml', signal)).value!.text;
    };

    const changed = createHandlers();
    expect(await changed.configure?.(changeSettings(settings, 'braceOnSameLine'), signal)).toEqual(ok(undefined));
    expect(loadCount).toBe(0);

    expect(await readStep(changed)).toContain('if (keyboard_check(vk_left)) {\n');
    expect(await readStep(createHandlers())).toContain('if (keyboard_check(vk_left))\n{\n');
});

test('changed settings apply to each open game and to a game that opens after the change', async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    await handlers.open(1, 'data.win', games.studio1, signal);
    await handlers.open(2, 'data.win', games.studio2, signal);
    await handlers.configure?.(changeSettings(settings, 'braceOnSameLine'), signal);
    await handlers.open(3, 'data.win', games.studio20, signal);

    for (const fileId of [1, 2, 3]) {
        const document = await handlers.read(fileId, await findKey(handlers, 'Step', fileId), 'gml', signal);
        expect(document.value!.text).toContain('if (keyboard_check(vk_left)) {\n');
    }
});
