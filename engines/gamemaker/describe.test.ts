import { missingView } from '#contract/checking';
import { formatTarget } from '#contract/document';
import type { Description, Engine } from '#contract/engine';
import { EngineError } from '#contract/reply';
import { readRows, type Row } from '#contract/rows';
import { expect, test } from 'bun:test';
import { games } from './fixture';
import { createGameMakerHandlers } from './handlers';
import { loadTestRuntime, useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

// opens a game and returns its rows and the function that describes a row
async function openGame(engine: Engine, file: File) {
    const fileId = await engine.open(file.name, file);
    const describe = ({ key }: Row) => engine.describe(formatTarget({ fileId, key }), 'gml');

    return { fileId, rows: readRows(await engine.list(fileId)), describe };
}

test("gamemaker engine describes each row of a game with the row's name and the row above", async () => {
    const { rows, describe } = await openGame(connect(), games.studio2);

    const described = await Promise.all(rows.map(describe));

    expect(described.map(description => [description?.text, description?.container])).toEqual(
        rows.map(({ name, parent }) => [name, rows[parent]?.name ?? null]),
    );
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
    expect(await describeName('take_hit')).toEqual(createDescription('take_hit', 'Create'));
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
