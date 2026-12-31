import { missingView } from '#contract/checking';
import { formatTarget } from '#contract/document';
import type { Description, Engine } from '#contract/engine';
import { EngineError } from '#contract/reply';
import { readRows, type Row } from '#contract/rows';
import { expect, mock, test } from 'bun:test';
import { changeSettings } from '../shared/testing';
import { describeRow } from './describe';
import { games } from './fixture';
import { createGameMakerHandlers } from './handlers';
import type { GameMakerExports } from './runtime';
import { createGame, findPath, loadTestRuntime, settingNames, settings, useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

// opens a game and returns its rows and the function that describes a row
async function openGame(engine: Engine, file: File) {
    const fileId = await engine.open(file.name, file);
    const describe = ({ key }: Row) => engine.describe(formatTarget({ fileId, key }), 'gml');

    return { fileId, rows: readRows(await engine.list(fileId)), describe };
}

test("gamemaker engine describes each row that isn't a function with the row's name and the row above", async () => {
    const { rows, describe } = await openGame(connect(), games.studio2);
    const others = rows.filter(({ kind }) => kind !== 'function');

    const described = await Promise.all(others.map(describe));

    expect(described.map(description => [description?.text, description?.container])).toEqual(
        others.map(({ name, parent }) => [name, rows[parent]?.name ?? null]),
    );
});

test("gamemaker engine describes a function with the function's declaration and the row above", async () => {
    const { rows, describe } = await openGame(connect(), games.studio2);

    const described = await Promise.all(rows.filter(({ kind }) => kind === 'function').map(describe));

    expect(described.map(description => [description?.text, description?.container])).toEqual([
        ['function take_hit(arg0)', 'Create'],
        ['function scr_announce(arg0, arg1)', 'Scripts'],
        ['function Shape(arg0) constructor', 'scr_button'],
        ['function describe()', 'scr_button'],
        ['function Button(arg0) : Shape(arg0) constructor', 'scr_button'],
        ['function describe()', 'scr_button'],
        ['function scr_damage(arg0, arg1)', 'Scripts'],
        ['function reset_scores(arg0)', 'scr_scores'],
        ['function text_width(arg0)', 'scr_text'],
        ['function text_center(arg0)', 'scr_text'],
    ]);
});

test('gamemaker engine describes a function with the same declaration with each setting changed', async () => {
    const engine = connect();
    const { rows, describe } = await openGame(engine, games.studio2022);
    const functions = rows.filter(({ kind }) => kind === 'function');

    for (const changed of [[], ...settingNames.map(name => [name]), settingNames]) {
        await engine.configure(changeSettings(settings, ...changed));

        const described = await Promise.all(functions.map(describe));
        expect([changed, described.map(description => description?.text)]).toEqual([changed, [
            'function flash(arg0)',
            'function Menu(arg0, arg1 = { ... }) constructor',
            'function close_menu(arg0)',
        ]]);
    }
});

test('gamemaker engine describes a script of GameMaker: Studio 1 with its name', async () => {
    const { rows, describe } = await openGame(connect(), games.studio1);

    expect(await describe(rows.find(({ name }) => name === 'scr_damage')!)).toEqual({
        text: 'scr_damage', container: 'Scripts', facts: [], missingFile: null,
    });
});

test("gamemaker engine describes a function of code that doesn't decompile with the function's name", async () => {
    const read = mock((_: number, _index: number) => JSON.stringify({ error: "The engine can't write the GML." }));
    const game = createGame({ scripts: { scr_text: ['text_width', 'text_center'] } });
    const row = findPath(game.rows, 'text_width');

    const exports = { Read: read } as Partial<GameMakerExports> as GameMakerExports;
    const description = await describeRow({ fileId: 1, file: game, row }, async () => exports);

    expect(description.text).toBe('text_width');
    expect(read.mock.calls).toEqual([[1, 0]]);
});

test('gamemaker engine describes a resource with its facts and any other row without facts', async () => {
    const { rows, describe } = await openGame(connect(), games.studio2);
    const describeName = (name: string) => describe(rows.find(row => row.name === name)!);
    const createDescription = (text: string, container: string | null, ...facts: Description['facts']): Description => {
        return { text, container, facts, missingFile: null };
    };

    expect(await describeName('spr_enemy')).toEqual(createDescription('spr_enemy', 'Sprites', ['size', '32 x 48'], ['frames', '2']));
    expect(await describeName('spr_player')).toEqual(createDescription('spr_player', 'Sprites', ['size', '1 x 1'], ['frames', '1']));
    expect(await describeName('snd_hit')).toEqual(createDescription('snd_hit', 'Sounds', ['file', 'snd_hit.wav']));
    expect(await describeName('fnt_menu')).toEqual(createDescription('fnt_menu', 'Fonts', ['font', 'Arial 12']));
    expect(await describeName('pth_patrol')).toEqual(createDescription('pth_patrol', 'Paths'));
    expect(await describeName('Resources')).toEqual(createDescription('Resources', null));
    expect(await describeName('take_hit')).toEqual(createDescription('function take_hit(arg0)', 'Create'));
});

test('gamemaker engine describes a global variable without a row with the count of the code entries that set it', async () => {
    const engine = connect();
    const { fileId } = await openGame(engine, games.studio2);
    const createDescription = (text: string, ...facts: Description['facts']) => ({ text, container: null, facts, missingFile: null });

    expect(await engine.describe(`|${fileId}:global.jumps`, 'gml')).toEqual(createDescription('global.jumps', ['set in', '2 code entries']));
    expect(await engine.describe(`|${fileId}:global.damage`, 'gml')).toEqual(createDescription('global.damage'));
    expect(await engine.describe(`|${fileId + 1}:global.jumps`, 'gml')).toBeNull();
});

test("gamemaker engine doesn't describe a local, a symbol outside the open files, an unknown row or a closed game's row", async () => {
    const engine = connect();
    const { fileId, rows, describe } = await openGame(engine, games.studio1);

    expect(await describe(rows[0])).not.toBeNull();
    for (const target of ['L:0', '|print', formatTarget({ fileId, key: rows.length }), formatTarget({ fileId: fileId + 1, key: 0 })]) {
        expect([target, await engine.describe(target, 'gml')]).toEqual([target, null]);
    }

    await engine.close(fileId);

    expect(await describe(rows[0])).toBeNull();
});

test("gamemaker engine describes a row of the game open under the target's file id, also after another game opens under that id", async () => {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    const { signal } = new AbortController();
    // describes the fourth row, which is a folder in the Studio 1 game and a sprite in the Studio 2 game
    const describe = async (fileId: number) => (await handlers.describe(formatTarget({ fileId, key: 3 }), 'gml', signal)).value?.text;

    await Promise.all([handlers.open(1, 'first.win', games.studio1, signal), handlers.open(2, 'second.win', games.studio2, signal)]);

    expect([await describe(1), await describe(2)]).toEqual(['Backgrounds', 'spr_player']);

    await handlers.close(1, signal);
    await handlers.open(1, 'second.win', games.studio2, signal);

    expect(await describe(1)).toBe('spr_player');
});

test('gamemaker engine refuses to describe a row in an unknown view', async () => {
    const engine = connect();
    const { fileId } = await openGame(engine, games.studio1);
    const refusal = new EngineError("The GameMaker engine doesn't have the view ?.");

    await expect(engine.describe(formatTarget({ fileId, key: 0 }), missingView)).rejects.toThrow(refusal);
});
