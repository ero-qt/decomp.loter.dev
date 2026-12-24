import { formatTarget, readTokens } from '#contract/document';
import { findDocumentRow, readRows } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import { expect, mock, spyOn, test } from 'bun:test';
import * as luaparse from 'luaparse';
import { createLuaHandlers } from './handlers';
import { compileSource, packGame, useLuaEngine } from './testing';

const connect = useLuaEngine();

// reads the text of each script and writes the function that each linked name points at after the name, like
// `f<f>()`, with the script before a function of another script, like `f<main.lua f>()`
async function readLinks(entries: Record<string, string | Uint8Array>): Promise<Record<string, string>> {
    const engine = connect();
    const fileId = await engine.open('game.love', packGame(entries));
    const rows = readRows(await engine.list(fileId));
    const links: Record<string, string> = {};

    for (const script of rows.filter(({ flags }) => flags === flagsOf('', 'document'))) {
        const document = await engine.read(fileId, script.key, 'lua');
        const uses = readTokens(document).filter(({ kind, flags }) => kind === 'function' && flags === 0);

        links[script.name] = uses.reduceRight((text, { start, length, target }) => {
            const index = rows.findIndex(({ key }) => formatTarget({ fileId, key }) === target);
            const owner = rows[findDocumentRow(rows, index)!];
            const shown = owner === script ? rows[index].name : `${owner.name} ${rows[index].name}`;

            return `${text.slice(0, start + length)}<${shown}>${text.slice(start + length)}`;
        }, document.text.trimEnd());
    }

    return links;
}

for (const { place, source, expected } of [
    {
        place: 'a function in a table that a local has',
        source: 'local T = {} function T.f() end T.f(1) return T["f"], T[ [[f]] ]',
        expected: 'local T = {} function T.f() end T.f<T.f>(1) return T["f<T.f>"], T[ [[f<T.f>]] ]',
    },
    {
        place: 'a function before its declaration',
        source: 'local Timer = {} function Timer.start() return Timer.after() end Timer.after = function() end',
        expected: 'local Timer = {} function Timer.start() return Timer.after<Timer.after>() end Timer.after = function() end',
    },
    {
        place: 'a function by a name with escapes, spaces or letters outside ASCII',
        source: 'T = { ["a b"] = function() end, größe = function() end } T["a b"]() T["gr\\195\\182\\195\\159e"]()',
        expected: 'T = { ["a b"] = function() end, größe = function() end } T["a b<a b>"]() T["gr\\195\\182\\195\\159e<größe>"]()',
    },
    {
        place: 'global functions and functions in global tables',
        source: 'function update() end function love.draw() update() end love.draw() update(love)',
        expected: 'function update() end function love.draw() update<update>() end love.draw<love.draw>() update<update>(love)',
    },
    {
        place: 'a function that a script calls without parentheses or gives to another function',
        source: 'function T.f() end T.f "x" T.f { T.f } print(T.f)',
        expected: 'function T.f() end T.f<T.f> "x" T.f<T.f> { T.f<T.f> } print(T.f<T.f>)',
    },
    {
        place: 'a function at the start of the text',
        source: 'f() function f() end',
        expected: 'f<f>() function f() end',
    },
    {
        place: '`self` in a method and in the functions inside the method',
        source: 'function a.T:f() self:g() return function() self.g(self) end end function a.T.g() end',
        expected: 'function a.T:f() self:g<a.T.g>() return function() self.g<a.T.g>(self) end end function a.T.g() end',
    },
    {
        place: 'a function that a method puts into `self`',
        source: 'function T:f() self.g = function() end end T.g()',
        expected: 'function T:f() self.g = function() end end T.g<self.g>()',
    },
    {
        place: "the inner method's `self` and then the outer method's again",
        source: 'function A:f() function B:f() self:g() end self:g() end function A:g() end function B:g() end',
        expected: 'function A:f() function B:f() self:g<B.g>() end self:g<A.g>() end function A:g() end function B:g() end',
    },
    {
        place: 'the functions in a table and in the tables inside the table',
        source: 'local T = { f = function() end, u = { ["g"] = function() end } } T.f() T.u.g() T.g()',
        expected: 'local T = { f = function() end, u = { ["g"] = function() end } } T.f<f>() T.u.g<g>() T.g()',
    },
    {
        place: 'the functions in the tables that a script assigns to globals and fields',
        source: 'T, T.u = { f = function() end }, { g = function() end } T.f() T.u.g()',
        expected: 'T, T.u = { f = function() end }, { g = function() end } T.f<f>() T.u.g<g>()',
    },
    {
        place: 'a function in a local table where another local or a global has the same name',
        source: 'function T.f() end local T = {} T.f() function T.f() end do local T = x T.f() end T.f() function g(T) T.f() end',
        expected: 'function T.f() end local T = {} T.f<T.f>() function T.f() end do local T = x T.f() end T.f<T.f>() function g(T) T.f() end',
    },
    {
        place: 'the path before a call or an index and not the names after it',
        source: 'function T.new() end T.new().x() T.new():new() list[1].new() list[T.new].T.new() ("x"):new()',
        expected: 'function T.new() end T.new<T.new>().x() T.new<T.new>():new() list[1].new() list[T.new<T.new>].T.new() ("x"):new()',
    },
    {
        place: 'a path apart from a field with a dot and from the names that a JavaScript object has',
        source: 'function a.b.c() end function a.constructor() end a["b.c"]() a.b.c() a.constructor() a.toString()',
        expected: 'function a.b.c() end function a.constructor() end a["b.c"]() a.b.c<a.b.c>() a.constructor<a.constructor>() a.toString()',
    },
    {
        place: 'a function apart from the loop variables and the locals of a block with the same name as its table',
        source: 'function T.f() end for T = 1, 2 do T.f() end for _, T in T.f do T.f() end repeat local T = x until T.f() T.f()',
        expected: 'function T.f() end for T = 1, 2 do T.f() end for _, T in T.f<T.f> do T.f() end repeat local T = x until T.f() T.f<T.f>()',
    },
    {
        place: "a function that a local table's constructor has and not the global table's in the constructor",
        source: 'function T.f() end local T = { f = function() T.f() end, g = T.f } T.f()',
        expected: 'function T.f() end local T = { f = function() T.f<T.f>() end, g = T.f<T.f> } T.f<f>()',
    },
    {
        place: "a method's `self` after a loop variable or a local function has hidden the name",
        source: 'function T:f() for self = 1, 2 do self:g() end self:g() local function self() end self:g() end function T:g() end',
        expected: 'function T:f() for self = 1, 2 do self:g() end self:g<T.g>() local function self() end self<self>:g() end function T:g() end',
    },
]) {
    test(`lua engine links ${place}`, async () => {
        expect(await readLinks({ 'main.lua': source })).toEqual({ 'main.lua': expected });
    });
}

for (const { place, source } of [
    {
        place: 'a function through a `self` that is a parameter, a local or outside a method',
        source: 'function T:g() end function T:f(self) self:g() end function T:h() local self = x self:g() end self:g()',
    },
    {
        place: 'a function in a table that a method assigns to `self`',
        source: 'function T:f() self = { g = function() end } end T.g()',
    },
    {
        place: 'a function in a table that is an argument, a returned value or in a list',
        source: 'local T = new({ f = function() end }) T.f() U = { { f = function() end }, [k] = { f = function() end } } U.f() return { f = f }',
    },
    {
        place: 'a path that gets 2 functions',
        source: 'if x then function T.f() end else function T.f() end end T.f() U = { f = function() end, f = function() end } U.f()',
    },
    {
        place: 'a path that gets a function and another value',
        source: 'function T.f() end T["f"] = x T.f() function g() end a, g = 1 g() function T:h() self.h = nil end T.h()',
    },
    {
        place: 'a call that only has the last name of a function',
        source: 'local T = {} function T:update() end obj:update() update() T.obj:update() obj.T:update()',
    },
]) {
    test(`lua engine doesn't link ${place}`, async () => {
        expect(await readLinks({ 'main.lua': source })).toEqual({ 'main.lua': source });
    });
}

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine links the calls in bytecode like ${name}`, async () => {
        const source = 'local T = {} function T.new() end function T:f() self:g() end function T:g() end function draw() T.new() end draw()';
        const { 'main.lua': text } = await readLinks({ 'main.lua': await compileSource(name, source).bytes() });

        expect(text.match(/\S+<[^>]*>/g)).toEqual(['self:g<T.g>', 'T.new<T.new>', 'draw<draw>']);
    });
}

test('lua engine links global functions in the other scripts of a game', async () => {
    expect(await readLinks({
        'a.lua': 'update() Timer.after() Timer.util.clamp() local Timer Timer.after()',
        'b.lua': 'function update() end Timer = { after = function() end, util = { clamp = function() end } }',
        'c.lua': await compileSource('shapes-jit.luac', 'update()').bytes(),
    })).toEqual({
        'a.lua': 'update<b.lua update>() Timer.after<b.lua after>() Timer.util.clamp<b.lua clamp>() local Timer Timer.after()',
        'b.lua': 'function update() end Timer = { after = function() end, util = { clamp = function() end } }',
        'c.lua': 'update<b.lua update>()',
    });
});

test('lua engine only links a global function that 2 scripts of a game declare inside each of the 2', async () => {
    expect(await readLinks({ 'a.lua': 'function f() end f()', 'b.lua': 'function f() end f()', 'c.lua': 'f()' })).toEqual({
        'a.lua': 'function f() end f<f>()',
        'b.lua': 'function f() end f<f>()',
        'c.lua': 'f()',
    });
});

test("lua engine doesn't link a function of Lua itself, like `require`, to another script's function of that name", async () => {
    const source = 'function require() end function string.trim() end require()';

    expect(await readLinks({ 'main.lua': 'require("x") string.trim()', 'mock.lua': source })).toEqual({
        'main.lua': 'require("x") string.trim<mock.lua string.trim>()',
        'mock.lua': 'function require() end function string.trim() end require<require>()',
    });
});

test("lua engine doesn't link a global that gets another value in its own script or in a third one", async () => {
    expect(await readLinks({ 'a.lua': 'function f() end function g() end', 'b.lua': 'f = 1 f() g()', 'c.lua': 'f() g()' })).toEqual({
        'a.lua': 'function f() end function g() end',
        'b.lua': 'f = 1 f() g<a.lua g>()',
        'c.lua': 'f() g<a.lua g>()',
    });
});

test("lua engine links a method's `self` to the functions that another script adds to the method's table", async () => {
    expect(await readLinks({ 'a.lua': 'T = {} function T:f() self:g() end', 'b.lua': 'function T:g() self:f() self:h() end' })).toEqual({
        'a.lua': 'T = {} function T:f() self:g<b.lua T.g>() end',
        'b.lua': 'function T:g() self:f<a.lua T.f>() self:h() end',
    });
});

test("lua engine doesn't link a name with bytes that aren't UTF-8 to a function with other bytes in its name", async () => {
    const entries = {
        'a.lua': 'T = { ["\\228"] = function() end } T["\\246"]()',
        'b.lua': Buffer.from('function b\xe4r() end b\xf6r() b\xf6r.f()', 'latin1'),
        'c.lua': Buffer.from('T["\\252"]() b\xfcr()', 'latin1'),
    };

    expect(await readLinks(entries)).toEqual({
        'a.lua': entries['a.lua'],
        'b.lua': 'function b\ufffdr() end b\ufffdr() b\ufffdr.f()',
        'c.lua': 'T["\\252"]() b\ufffdr()',
    });
});

test("lua engine doesn't link a function of another script's local table", async () => {
    const entries = { 'a.lua': 'local T = {} function T.f() end local function g() end', 'b.lua': 'T.f() g()' };

    expect(await readLinks(entries)).toEqual(entries);
});

test("lua engine links the scripts of a game beside a script that doesn't parse", async () => {
    expect(await readLinks({ 'a.lua': 'function f( end', 'b.lua': 'f()', 'c.lua': 'function f() end' })).toEqual({
        'a.lua': 'function f( end',
        'b.lua': 'f<c.lua f>()',
        'c.lua': 'function f() end',
    });
});

test("lua engine only searches a game's scripts for global functions with the first document", async () => {
    const parse = spyOn(luaparse, 'parse');

    try {
        const handlers = createLuaHandlers();
        const { signal } = new AbortController();
        const game = packGame({ 'a.lua': 'f()', 'b.lua': 'function f() end', 'c.lua': 'f()' });
        await handlers.open(1, game.name, game, signal);

        const readCount = async (key: number) => {
            parse.mockClear();
            expect((await handlers.read(1, key, 'lua', signal)).value!.targets).toContain('1:2');

            return parse.mock.calls.length;
        };

        expect([await readCount(0), await readCount(3), await readCount(0)]).toEqual([4, 1, 1]);
    } finally {
        mock.restore();
    }
});

test('lua engine starts the search for global functions again after a cancel', async () => {
    const handlers = createLuaHandlers();
    const { signal } = new AbortController();
    const game = packGame({ 'a.lua': 'f()', 'b.lua': 'function f() end', 'c.lua': 'f = nil' });
    await handlers.open(1, game.name, game, signal);

    const canceled = new AbortController();
    const { parse } = luaparse;
    // cancels the call while the search reads the first script
    spyOn(luaparse, 'parse').mockImplementation((text, options) => {
        canceled.abort();

        return parse(text, options);
    });

    try {
        await expect(handlers.read(1, 0, 'lua', canceled.signal)).rejects.toThrow('aborted');
        await expect(handlers.findReferences('1:2', 'lua', AbortSignal.abort())).rejects.toThrow('aborted');
    } finally {
        mock.restore();
    }

    expect((await handlers.read(1, 0, 'lua', signal)).value!.targets).toEqual(['1:0']);
});

test('lua engine reads a document while another first read of the game is canceled', async () => {
    const handlers = createLuaHandlers();
    const { signal } = new AbortController();
    const game = packGame({ 'a.lua': 'f()', 'b.lua': 'function f() end', 'c.lua': 'f()' });
    await handlers.open(1, game.name, game, signal);

    const canceled = new AbortController();
    const canceledRead = handlers.read(1, 0, 'lua', canceled.signal);
    const reads = [handlers.read(1, 0, 'lua', signal), handlers.read(1, 3, 'lua', signal)];
    canceled.abort();

    await expect(canceledRead).rejects.toThrow('aborted');
    expect((await Promise.all(reads)).map(({ value }) => value!.targets)).toEqual([['1:0', '1:2'], ['1:3', '1:2']]);
});
