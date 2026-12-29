import { missingView } from '#contract/checking';
import { formatTarget } from '#contract/document';
import { EngineError } from '#contract/reply';
import { readRows } from '#contract/rows';
import { expect, mock, spyOn, test } from 'bun:test';
import * as luaparse from 'luaparse';
import { files } from './fixture';
import { createLuaHandlers } from './handlers';
import { compileSource, packGame, startDecompiler, useLuaEngine } from './testing';

const connect = useLuaEngine();

// opens a file and returns the function that lists the names of the scripts that use the row with a name
async function openFile(file: File): Promise<(name: string) => Promise<string[]>> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    const names = rows.map(row => row.name);
    const targets = rows.map(({ key }) => formatTarget({ fileId, key }));

    return async name => {
        const references = await engine.findReferences(targets[names.indexOf(name)], 'lua');
        expect(references.every(({ ranges }) => ranges === null)).toBe(true);

        return references.map(({ user }) => names[targets.indexOf(user)]);
    };
}

test('lua engine finds the plain and compiled scripts that use a function', async () => {
    const findUsers = await openFile(packGame({
        'main.lua': 'function love.update() Timer.after(1) end Timer.after(2)',
        'player.lua': await compileSource('shapes-jit.luac', 'function jump() Timer.after(3) end').bytes(),
        'timer.lua': 'Timer = {} function Timer.after() end function Timer.every() Timer.after() end',
        'unused.lua': 'after() other.after() print("Timer.after")',
    }));

    expect(await findUsers('Timer.after')).toEqual(['main.lua', 'player.lua', 'timer.lua']);
    expect(await findUsers('jump')).toEqual([]);
    expect(await findUsers('Timer.every')).toEqual([]);
});

test('lua engine finds the users of a function of a compiled script and of a local function', async () => {
    const findUsers = await openFile(packGame({
        'a.lua': await compileSource('shapes.luac', 'local function sum() end function total() return sum() end').bytes(),
        'b.lua': 'total() sum()',
    }));

    expect(await findUsers('total')).toEqual(['b.lua']);
    expect(await findUsers('sum')).toEqual(['a.lua']);
});

test('lua engine finds the scripts that write the name of a function with other escapes', async () => {
    const findUsers = await openFile(packGame({
        'a.lua': 'T = { ["a b"] = function() end, ["\\99"] = function() end, größe = function() end, [ [[\\100]] ] = function() end }',
        'b.lua': 'T["a\\32b"]() T.c() T["gr\\195\\182\\195\\159e"]() T["\\\\100"]()',
        'c.lua': 'T["a\\x20b"]() T["\\x63"]() T.größe() T[ [[\\100]] ]()',
        'd.lua': 'T["\\100"]() print("\\n")',
    }));

    for (const name of ['a b', 'c', 'größe', '\\100']) {
        expect(await findUsers(name)).toEqual(['b.lua', 'c.lua']);
    }
});

test('lua engine finds the scripts that require a script', async () => {
    const findUsers = await openFile(packGame({
        'a.lua': "require 'libs.timer'",
        'b.lua': await compileSource('shapes-jit.luac', "local Timer = require 'libs/timer'").bytes(),
        'c.lua': 'require "libs.\\116imer"',
        'd.lua': 'print("libs.timer") require "timer"',
        'libs/timer.lua': 'return {}',
    }));

    expect(await findUsers('timer.lua')).toEqual(['a.lua', 'b.lua', 'c.lua']);
    expect(await findUsers('a.lua')).toEqual([]);
});

test('lua engine finds the scripts that use a function under another name', async () => {
    const findUsers = await openFile(packGame({
        'main.lua': "local M = require 'math2' M.limit(1)",
        'math2.lua': 'local function clamp() end return { limit = clamp }',
        'other.lua': 'limit() M.limit()',
    }));

    expect(await findUsers('clamp')).toEqual(['main.lua', 'math2.lua']);
});

test('lua engine finds the users of a function again after a cancel', async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const { signal } = new AbortController();
    const game = packGame({ 'a.lua': 'function f() end', 'b.lua': 'f()', 'c.lua': 'f()' });
    await handlers.open(1, game.name, game, signal);
    await handlers.read(1, 0, 'lua', signal);

    const canceled = new AbortController();
    const { parse } = luaparse;
    // cancels the call while the search reads the first script
    spyOn(luaparse, 'parse').mockImplementation((text, options) => {
        canceled.abort();

        return parse(text, options);
    });

    try {
        await expect(handlers.findReferences('1:1', 'lua', canceled.signal)).rejects.toThrow('aborted');
    } finally {
        mock.restore();
    }

    expect((await handlers.findReferences('1:1', 'lua', signal)).value!.map(({ user }) => user)).toEqual(['1:11', '1:15']);
});

test('lua engine parses no script again to find the users of a second function', async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const { signal } = new AbortController();
    const game = packGame({ 'a.lua': 'function f() end function g() end', 'b.lua': 'f() local x = g', 'c.lua': 'f()' });
    await handlers.open(1, game.name, game, signal);
    const first = await handlers.findReferences('1:1', 'lua', signal);
    const parse = spyOn(luaparse, 'parse');

    try {
        expect((await handlers.findReferences('1:2', 'lua', signal)).value!.map(({ user }) => user)).toEqual(['1:22']);
        expect(await handlers.findReferences('1:1', 'lua', signal)).toEqual(first);
        expect(parse).not.toHaveBeenCalled();
    } finally {
        mock.restore();
    }

    expect(first.value!.map(({ user }) => user)).toEqual(['1:22', '1:32']);
});

test('lua engine finds the users in the file that opens with the id of a closed file', async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const { signal } = new AbortController();
    const games = [
        packGame({ 'a.lua': 'function f() end', 'b.lua': 'f()', 'c.lua': 'f()' }),
        packGame({ 'a.lua': 'function f() end', 'b.lua': '', 'c.lua': 'f()' }),
    ];
    const users: string[][] = [];

    for (const game of games) {
        await handlers.open(1, game.name, game, signal);
        users.push((await handlers.findReferences('1:1', 'lua', signal)).value!.map(({ user }) => user));
        await handlers.close(1, signal);
    }

    expect(users).toEqual([['1:11', '1:15'], ['1:12']]);
});

test('lua engine finds the script of a file with 1 script as the user of its function', async () => {
    const findUsers = await openFile(files.lua51);

    expect(await findUsers('multiply')).toEqual(['shapes.lua']);
    expect(await findUsers('makeCounter')).toEqual([]);
});

test('lua engine finds no user of a script that no script requires, a folder, a resource, a local and an unknown row', async () => {
    const engine = connect();
    const game = packGame({ 'libs/a.lua': 'function f() end f()', 'image.png': 'an image' });
    const fileId = await engine.open(game.name, game);
    const rows = readRows(await engine.list(fileId));
    const others = rows.filter(({ kind }) => kind !== 'function').map(({ key }) => formatTarget({ fileId, key }));
    const targets = [...others, formatTarget({ fileId, key: rows.length }), 'L:0', '|f'];

    expect(others).toHaveLength(4);
    expect(await Promise.all(targets.map(target => engine.findReferences(target, 'lua')))).toEqual(targets.map(() => []));
});

test('lua engine parses no script to find the users of a folder or a resource', async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const { signal } = new AbortController();
    const game = packGame({ 'libs/a.lua': 'function f() end', 'main.lua': 'f()', 'image.png': 'an image' });
    await handlers.open(1, game.name, game, signal);
    const rows = readRows((await handlers.list(1, signal)).value!);
    const parse = spyOn(luaparse, 'parse');

    try {
        for (const { key, kind } of rows.filter(row => row.flags === 0 && row.kind !== 'function')) {
            await handlers.findReferences(formatTarget({ fileId: 1, key }), 'lua', signal);
            expect(parse, kind).not.toHaveBeenCalled();
        }

        await handlers.findReferences(formatTarget({ fileId: 1, key: rows.find(row => row.kind === 'function')!.key }), 'lua', signal);
        expect(parse).toHaveBeenCalled();
    } finally {
        mock.restore();
    }
});

test("lua engine refuses to find users in a view that it doesn't have", async () => {
    const engine = connect();
    const fileId = await engine.open(files.lua51.name, files.lua51);

    await expect(engine.findReferences(formatTarget({ fileId, key: 1 }), missingView)).rejects.toBeInstanceOf(EngineError);
});
