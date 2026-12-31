import { missingView } from '#contract/checking';
import { formatTarget, parseTarget, readTokens } from '#contract/document';
import type { Engine } from '#contract/engine';
import { EngineError } from '#contract/reply';
import { readRows } from '#contract/rows';
import { hasModifier } from '#contract/symbols';
import { expect, mock, test } from 'bun:test';
import { changeSettings } from '../shared/testing';
import { games } from './fixture';
import { findUsers } from './references';
import type { OpenGame } from './rows';
import type { GameMakerExports } from './runtime';
import { breakFirstCode, createGame, findPath, settingNames, settings, useGameMakerEngine, writePath } from './testing';

const connect = useGameMakerEngine();

// opens a game and returns the function that lists the paths of the rows that use the row at a path or the global
// variable without a row
async function openGame(file: File): Promise<(path: string) => Promise<string[]>> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    return async path => {
        const target = path.startsWith('|') ? `|${fileId}:${path.slice(1)}` : formatTarget({ fileId, key: findPath(rows, path).key });
        const references = await engine.findReferences(target, 'gml');
        expect(references.every(({ ranges }) => ranges === null)).toBe(true);

        return references.map(({ user }) => writePath(rows, rows.find(({ key }) => formatTarget({ fileId, key }) === user)!.key));
    };
}

test.each([
    ['studio1', ['obj_player Alarm 0', 'room0 Creation Code', 'scr_damage']],
    ['studio2', ['room0 Creation Code', 'scr_damage']],
] as const)('gamemaker engine finds the code of the %s game that uses a function', async (game, announceUsers) => {
    const findPaths = await openGame(games[game]);

    expect(await findPaths('scr_damage')).toEqual(['obj_player Step', 'tl_intro Moment 30']);
    expect(await findPaths('scr_announce')).toEqual([...announceUsers]);
});

test('gamemaker engine finds the users of a constructor, of a function in a script with more functions and in a template string', async () => {
    const findPaths = await openGame(games.studio2);

    expect(await findPaths('Button')).toEqual(['obj_enemy Step']);
    expect(await findPaths('Shape')).toEqual(['scr_button']);
    expect(await findPaths('text_width')).toEqual(['scr_text']);
    expect(await findPaths('text_center')).toEqual([]);
    expect(await (await openGame(games.studio2023))('write_score')).toEqual(['obj_player Create']);
    expect(await (await openGame(games.studio2024))('write_score')).toEqual(['obj_player Create', 'obj_player Step']);
});

test("gamemaker engine finds the users of an event's function in the events of the object only", async () => {
    const findPaths = await openGame(games.studio2);

    // leaves out the collision event of obj_player, which calls `other.take_hit`
    expect(await findPaths('take_hit')).toEqual(['obj_enemy Step']);
});

test('gamemaker engine finds the code that uses a global variable, also the code that declares it when it uses the variable again', async () => {
    const findPaths = await openGame(games.studio2);

    expect(await findPaths('global.lives_left')).toEqual(['obj_player Draw GUI', 'room0 Creation Code']);
    expect(await findPaths('global.scores')).toEqual(['scr_scores']);
    expect(await findPaths('|global.totals')).toEqual(['scr_scores']);
    expect(await findPaths('|global.jumps')).toEqual(['obj_player Key Press - Space', 'room0 obj_player 100000']);
    expect(await findPaths('|global.damage')).toEqual(['obj_player Collision with obj_enemy']);
    expect(await findPaths('|global.missing')).toEqual([]);
});

test.each([
    ['studio1', { obj_player: ['scr_damage'], spr_enemy: ['obj_player Alarm 0'] }],
    ['studio2', { obj_player: ['scr_damage'], spr_enemy: ['obj_enemy Create'], spr_player: [] }],
    // has the object as a reference and not as a number
    ['studio2024', { obj_player: ['obj_player Step'] }],
] as const)('gamemaker engine finds the code of the %s game that uses an object or a sprite', async (game, users) => {
    const findPaths = await openGame(games[game]);

    for (const [name, paths] of Object.entries(users)) {
        expect([name, await findPaths(name)]).toEqual([name, [...paths]]);
    }
});

// lists each symbol of an open game that has a row or that a document links, with the documents that link the symbol
// and the users that the engine finds
async function readUsers(engine: Engine, fileId: number) {
    const rows = readRows(await engine.list(fileId));
    const links: [target: string, user: string][] = [];
    for (const { key } of rows.filter(({ flags }) => hasModifier(flags, 'document'))) {
        const linked = readTokens(await engine.read(fileId, key, 'gml')).filter(({ flags, target }) => {
            return flags === 0 && !('local' in parseTarget(target!));
        });
        links.push(...linked.map(({ target }): [string, string] => [target!, formatTarget({ fileId, key })]));
    }

    // searches for all symbols at once, like a visitor who doesn't wait for a search
    const targets = [...new Set([...rows.map(({ key }) => formatTarget({ fileId, key })), ...links.map(([target]) => target)])];
    const found = await Promise.all(targets.map(target => engine.findReferences(target, 'gml')));

    return {
        linked: targets.map(target => [target, ...new Set(links.filter(link => link[0] === target).map(([, user]) => user))]),
        found: targets.map((target, index) => [target, ...found[index].map(({ user }) => user)]),
    };
}

test.each(Object.keys(games) as (keyof typeof games)[])('gamemaker engine finds each document of the %s game that links a symbol', async game => {
    const engine = connect();
    const fileId = await engine.open('data.win', games[game]);
    const users = await readUsers(engine, fileId);

    expect(users.found).toEqual(users.linked);

    await engine.configure(changeSettings(settings, ...settingNames));

    expect(await readUsers(engine, fileId)).toEqual(users);
});

test("gamemaker engine finds users and strings in a game with a code entry that doesn't decompile", async () => {
    const engine = connect();
    const fileId = await engine.open('data.win', new File([await breakFirstCode(games.studio1)], 'data.win'));
    const rows = readRows(await engine.list(fileId));

    const references = await engine.findReferences(formatTarget({ fileId, key: findPath(rows, 'scr_damage').key }), 'gml');

    expect(references.map(({ user }) => user)).toEqual(
        ['obj_player Step', 'tl_intro Moment 30'].map(path => formatTarget({ fileId, key: findPath(rows, path).key })),
    );
    expect((await engine.listStrings(fileId)).map(({ text }) => text)).toContain('welcome');
});

test("gamemaker engine doesn't find users of a folder, an event, a script file and a room without a use", async () => {
    const findPaths = await openGame(games.studio2);

    for (const path of ['Objects', 'obj_player Step', 'scr_button', 'room0']) {
        expect([path, await findPaths(path)]).toEqual([path, []]);
    }
});

test('gamemaker engine refuses to find references in an unknown view and finds none in a closed game', async () => {
    const engine = connect();
    const fileId = await engine.open('data.win', games.studio2);
    const target = formatTarget({ fileId, key: findPath(readRows(await engine.list(fileId)), 'scr_damage').key });

    await expect(engine.findReferences(target, missingView)).rejects.toThrow(new EngineError("The GameMaker engine doesn't have the view ?."));
    await engine.close(fileId);
    expect(await engine.findReferences(target, 'gml')).toEqual([]);
});

// finds the users of a function in a game whose code entries have the texts, as the paths of the users, and returns the
// indexes of the entries that the search read too
async function findPathsIn(game: OpenGame, path: string, users: { code: number; needsCheck: boolean }[], readText: (entry: number) => string) {
    const read = mock((_: number, entry: number) => JSON.stringify({ value: readText(entry), error: null }));
    const exports = { FindUsers: () => JSON.stringify({ value: users, error: null }), Read: read } as Partial<GameMakerExports> as GameMakerExports;
    const references = await findUsers(exports, { fileId: 1, file: game, row: findPath(game.rows, path) }, new AbortController().signal);

    return {
        paths: references.map(({ user }) => writePath(game.rows, game.rows.find(({ key }) => formatTarget({ fileId: 1, key }) === user)!.key)),
        entries: read.mock.calls.map(([, entry]) => entry),
    };
}

test("findUsers leaves out code whose GML doesn't use the function", async () => {
    const game = createGame({ oldScripts: ['scr_first', 'scr_second', 'scr_third'] });
    const texts = ['', 'script_execute(argument0, 0);', 'script_execute(scr_first);'];
    const users = [{ code: 1, needsCheck: true }, { code: 2, needsCheck: true }];

    expect((await findPathsIn(game, 'scr_first', users, entry => texts[entry])).paths).toEqual(['scr_third']);
});

test('findUsers only reads the code that needs a check when many code entries use the function', async () => {
    const names = Array.from({ length: 300 }, (_, index) => `scr_${index}`);
    const game = createGame({ oldScripts: names });
    const users = names.map((_, code) => ({ code, needsCheck: code < 2 }));

    const { paths, entries } = await findPathsIn(game, 'scr_0', users, entry => entry === 1 ? 'scr_0();' : '');

    expect(paths).toEqual(names.slice(1));
    expect(entries).toEqual([0, 1]);
});

test("findUsers skips code that doesn't decompile and stops for an aborted search", async () => {
    const game = createGame({ oldScripts: ['scr_first', 'scr_second'] });
    const exports = {
        FindUsers: () => JSON.stringify({ value: [{ code: 1, needsCheck: false }], error: null }),
        Read: () => JSON.stringify({ error: "The engine can't write the GML." }),
    } as Partial<GameMakerExports> as GameMakerExports;
    const found = { fileId: 1, file: game, row: findPath(game.rows, 'scr_first') };

    expect(await findUsers(exports, found, new AbortController().signal)).toEqual([]);
    await expect(findUsers(exports, found, AbortSignal.abort())).rejects.toThrow('aborted');
});

test('findUsers reads the code of a global variable that the bytecode only has as an array and the code that declares the variable', async () => {
    const game = createGame({ oldScripts: ['scr_first', 'scr_second', 'scr_third'], variables: { marks: ['gml_Script_scr_first'] } });
    const texts = ['global.marks = 1;', 'marks[0] = 1;', 'return global.marks;'];
    const users = [{ code: 0, needsCheck: false }, { code: 1, needsCheck: true }, { code: 2, needsCheck: false }];
    const exports = {
        FindGlobalUsers: () => JSON.stringify({ value: users, error: null }),
        Read: (_: number, entry: number) => JSON.stringify({ value: texts[entry], error: null }),
    } as Partial<GameMakerExports> as GameMakerExports;

    const references = await findUsers(exports, { fileId: 1, file: game, row: findPath(game.rows, 'global.marks') }, new AbortController().signal);

    expect(references.map(({ user }) => user)).toEqual([formatTarget({ fileId: 1, key: findPath(game.rows, 'scr_third').key })]);
});
