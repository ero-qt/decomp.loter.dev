import { readTokens } from '#contract/document';
import { readRows } from '#contract/rows';
import { expect, mock, spyOn, test } from 'bun:test';
import * as luaparse from 'luaparse';
import { createLuaHandlers } from './handlers';
import { compileSource, packGame, readLinks, startDecompiler, useLuaEngine } from './testing';

const connect = useLuaEngine();

const timer = 'local Timer = {} function Timer.after() end return Timer';

for (const { place, entries, expected } of [
    {
        place: 'the name and the functions of a required script',
        entries: { 'main.lua': "local Timer = require 'hump.timer' Timer.after(1) return Timer['after']", 'hump/timer.lua': timer },
        expected: {
            'main.lua': "local Timer = require 'hump.timer<hump/timer.lua>' Timer.after<hump/timer.lua Timer.after>(1) "
                + "return Timer['after<hump/timer.lua Timer.after>']",
        },
    },
    {
        place: 'a function right after `require` in each form of the call',
        entries: {
            'main.lua': 'require("a").f() require "a".f() require [[a]].f() require "\\97":f() require(\'a\')',
            'a.lua': 'return { f = function() end }',
        },
        expected: {
            'main.lua': 'require("a<a.lua>").f<a.lua f>() require "a<a.lua>".f<a.lua f>() require [[a<a.lua>]].f<a.lua f>() '
                + 'require "\\97<a.lua>":f<a.lua f>() require(\'a<a.lua>\')',
        },
    },
    {
        place: 'a required script by a path with slashes and from a script in a folder',
        entries: { 'libs/a.lua': "require 'libs/b' require 'b'", 'libs/b.lua': '', 'main.lua': '' },
        expected: { 'libs/a.lua': "require 'libs/b<libs/b.lua>' require 'b'" },
    },
    {
        place: "a folder's `init.lua`",
        entries: { 'main.lua': "require('hump').f()", 'hump/init.lua': 'function f() end return { f = f }' },
        expected: {
            'main.lua': "require('hump<hump/init.lua>').f<hump/init.lua f>()",
            'hump/init.lua': 'function f() end return { f = f<f> }',
        },
    },
    {
        place: "a script before the `init.lua` in a folder with the script's name",
        entries: {
            'main.lua': "require('a').f() require('a').g()",
            'a.lua': 'return { f = function() end }',
            'a/init.lua': 'return { g = function() end }',
        },
        expected: { 'main.lua': "require('a<a.lua>').f<a.lua f>() require('a<a.lua>').g()" },
    },
    {
        place: 'the functions of a script that a global gets in another script',
        entries: { 'main.lua': "Timer = require 'hump.timer'", 'player.lua': 'Timer.after()', 'hump/timer.lua': timer },
        expected: { 'main.lua': "Timer = require 'hump.timer<hump/timer.lua>'", 'player.lua': 'Timer.after<hump/timer.lua Timer.after>()' },
    },
    {
        place: 'the functions of a script that a field gets',
        entries: {
            'main.lua': "lib.a = require 'a' local t = { a = require 'a', ['b'] = { c = require 'a' } } lib.a.f() t.a.f() t.b.c.f()",
            'a.lua': 'return { f = function() end }',
            'other.lua': 'lib.a.f()',
        },
        expected: {
            'main.lua': "lib.a = require 'a<a.lua>' local t = { a = require 'a<a.lua>', ['b'] = { c = require 'a<a.lua>' } } "
                + 'lib.a.f<a.lua f>() t.a.f<a.lua f>() t.b.c.f<a.lua f>()',
            'other.lua': 'lib.a.f<a.lua f>()',
        },
    },
    {
        place: 'the functions of a script that a script returns',
        entries: { 'main.lua': "require('b').f()", 'a.lua': 'return { f = function() end }', 'b.lua': "return require 'a'" },
        expected: { 'main.lua': "require('b<b.lua>').f<a.lua f>()", 'b.lua': "return require 'a<a.lua>'" },
    },
    {
        place: 'a function that a script returns',
        entries: { 'main.lua': "new = require 'a' new()", 'a.lua': 'local function create() end return create' },
        expected: { 'main.lua': "new = require 'a<a.lua>' new<a.lua create>()", 'a.lua': 'local function create() end return create<create>' },
    },
    {
        place: 'the functions that a script adds to a required script',
        entries: {
            'main.lua': "local M = require 'b' M.f() M.g()",
            'a.lua': 'return { f = function() end }',
            'b.lua': "local M = require 'a' function M.g() M.f() end return M",
        },
        expected: {
            'main.lua': "local M = require 'b<b.lua>' M.f<a.lua f>() M.g<b.lua M.g>()",
            'b.lua': "local M = require 'a<a.lua>' function M.g() M.f<a.lua f>() end return M",
        },
    },
    {
        place: 'the functions that a third script adds to a global table that a script returns',
        entries: { 'main.lua': "require('a').f() require('a').g()", 'a.lua': 'T = {} function T.f() end return T', 'b.lua': 'function T.g() end' },
        expected: { 'main.lua': "require('a<a.lua>').f<a.lua T.f>() require('a<a.lua>').g<b.lua T.g>()" },
    },
    {
        place: 'the functions in a table inside a required table',
        entries: {
            'main.lua': "local a = require 'a' function a.u.g() end a.u.f() a.u.g() a.v.f()",
            'a.lua': 'return { u = { f = function() end } }',
        },
        expected: { 'main.lua': "local a = require 'a<a.lua>' function a.u.g() end a.u.f<a.lua f>() a.u.g<a.u.g>() a.v.f()" },
    },
    {
        place: "a method's `self` to a required script",
        entries: { 'main.lua': "local T = require 'a' function T:g() self:f() self:g() end", 'a.lua': 'return { f = function() end }' },
        expected: { 'main.lua': "local T = require 'a<a.lua>' function T:g() self:f<a.lua f>() self:g<T.g>() end" },
    },
    {
        place: "a script's own function before the required one with the same name",
        entries: { 'main.lua': "local T = require 'a' function T.f() end T.f()", 'a.lua': 'return { f = function() end }' },
        expected: { 'main.lua': "local T = require 'a<a.lua>' function T.f() end T.f<T.f>()" },
    },
    {
        place: 'the last top-level result of a script and only its first value',
        entries: {
            'main.lua': "require('a').f() require('a').g() require('a').h()",
            'a.lua': 'if x then return { g = function() end } end return { f = function() end }, { h = function() end }',
        },
        expected: { 'main.lua': "require('a<a.lua>').f<a.lua f>() require('a<a.lua>').g() require('a<a.lua>').h()" },
    },
    {
        place: 'the required names in a script that requires itself or a broken script',
        entries: { 'main.lua': "require 'main' require('a').f()", 'a.lua': 'return { f = function( end }' },
        expected: { 'main.lua': "require 'main<main.lua>' require('a<a.lua>').f()" },
    },
    {
        place: 'the functions of 2 required scripts that both use the same global name',
        entries: {
            'main.lua': "require('a').f() require('b').f() M.f()",
            'a.lua': 'M = {} function M.f() end return M',
            'b.lua': 'M = {} function M.f() end return M',
        },
        expected: { 'main.lua': "require('a<a.lua>').f<a.lua M.f>() require('b<b.lua>').f<b.lua M.f>() M.f()" },
    },
    {
        place: 'required scripts with the names that a JavaScript object has',
        entries: {
            'main.lua': "require('__proto__').f() require 'constructor' require 'toString'",
            '__proto__.lua': 'function f() end return { f = f }',
        },
        expected: {
            'main.lua': "require('__proto__<__proto__.lua>').f<__proto__.lua f>() require 'constructor' require 'toString'",
            '__proto__.lua': 'function f() end return { f = f<f> }',
        },
    },
]) {
    test(`lua engine links ${place}`, async () => {
        expect(await readLinks(connect(), entries)).toEqual({ ...entries, ...expected });
    });
}

for (const { place, source, expected } of [
    {
        place: 'the function that a field or a global gets by name',
        source: 'local function create() end T.new = create make = T.new T.new() make()',
        expected: 'local function create() end T.new = create<create> make = T.new<create> T.new<create>() make<create>()',
    },
    {
        place: 'the function that a field gets through a local',
        source: 'local T = {} function T.f() end local f = T.f U.g = f U.g() f()',
        expected: 'local T = {} function T.f() end local f = T.f<T.f> U.g = f U.g<T.f>() f()',
    },
    {
        place: 'the functions of a table that has another name',
        source: 'local T = {} function T.f() end local U = T U.f() V = U V.f()',
        expected: 'local T = {} function T.f() end local U = T U.f<T.f>() V = U V.f<T.f>()',
    },
    {
        place: 'the functions in a table with a metatable',
        source: 'local T = setmetatable({ f = function() end }, { g = function() end }) T.f() T.g() '
            + 'U = setmetatable(T, m) U.f() setmetatable(U, m).f()',
        expected: 'local T = setmetatable({ f = function() end }, { g = function() end }) T.f<f>() T.g() '
            + 'U = setmetatable(T, m) U.f<f>() setmetatable(U, m).f<f>()',
    },
    {
        place: 'a function of a local that gets its table after its declaration',
        source: 'local T, U T = { f = function() end } U = T U.f()',
        expected: 'local T, U T = { f = function() end } U = T U.f<f>()',
    },
]) {
    test(`lua engine links ${place}`, async () => {
        expect(await readLinks(connect(), { 'main.lua': source })).toEqual({ 'main.lua': expected });
    });
}

for (const { place, source, expected } of [
    {
        place: 'a script that the game only has in another folder or in other case',
        source: "require('b').f() require('A').f() require('a.a')",
    },
    {
        place: 'a required name that is more than 1 plain string',
        source: "require('a' .. x).f() require(a).f() require(('a'):lower()).f() require()",
    },
    {
        place: 'a `require` that is a local, a parameter or a field',
        source: "do local require = x require('a').f() end function g(require) require 'a' end x.require 'a'",
    },
    {
        place: 'a `require` that the script replaces',
        source: "require('a').f() function require() end",
        expected: "require<require>('a').f() function require() end",
    },
    {
        place: 'a table with a metatable from a `setmetatable` that the script replaces',
        source: 'T = setmetatable({ f = function() end }, m) T.f() setmetatable = x',
    },
    {
        place: 'a table with a metatable from a local `setmetatable`',
        source: 'local setmetatable = x T = setmetatable({ f = function() end }, m) T.f()',
    },
    {
        place: 'a function of a table that gets another value later',
        source: 'U = { f = function() end } local T = U T.f() T = x V = U V.f() V = nil',
    },
    {
        place: 'a function that gets another value under the other name',
        source: 'function f() end T.f = f f = x T.f()',
    },
    {
        place: 'a function through a value that is only known when the script runs',
        source: 'U = { f = function() end } T = U or x T.f() T.g, V = new(U) V.f() T.g.f()',
    },
    {
        place: 'a path that is its own value or the value of its value',
        source: 'T = T T.f() a.b = a a.b.b.c() U = V V = U U.f() local x = y y = x y.z.f() W = W.a.b W.a.b.c()',
    },
]) {
    test(`lua engine doesn't link ${place}`, async () => {
        const entries = { 'main.lua': source, 'a.lua': 'return { f = function() end }', 'libs/b.lua': 'return { f = function() end }' };
        const { 'main.lua': text } = await readLinks(connect(), entries);

        expect(text).toBe(expected ?? source);
    });
}

test("lua engine doesn't link a function that a required script replaces or that 2 scripts give a global", async () => {
    const entries = {
        'a.lua': 'local T = {} function T.f() end T.f = nil return T',
        'b.lua': "X = require 'c'",
        'c.lua': 'return { g = function() end }',
        'd.lua': "X = require 'c'",
        'main.lua': "require('a').f() X.g()",
    };

    expect((await readLinks(connect(), entries))['main.lua']).toBe("require('a<a.lua>').f() X.g()");
});

test("lua engine doesn't link a required name with other bytes or with a dot in a folder's name", async () => {
    const entries = {
        // has the name that a zip file's name with bytes that aren't UTF-8 decodes to
        'b\ufffdr.lua': 'return { f = function() end }',
        'libs.old/a.lua': 'return { f = function() end }',
        'main.lua': "require('b\\228r').f() require('libs.old.a').f() require('libs.old/a').f()",
    };

    expect(await readLinks(connect(), entries)).toEqual(entries);
});

test("lua engine doesn't link a required name to a `.luac` file", async () => {
    const entries = {
        'a.luac': 'return { f = function() end }',
        'b.luac': 'return { f = function() end }',
        'b/init.lua': 'return { g = function() end }',
        'main.lua': "require('a').f() require('b').f() require('b').g()",
    };

    expect((await readLinks(connect(), entries))['main.lua'])
        .toBe("require('a').f() require('b<b/init.lua>').f() require('b<b/init.lua>').g<b/init.lua g>()");
});

test('lua engine links the functions of scripts that require each other', async () => {
    expect(await readLinks(connect(), {
        'a.lua': "local A = {} local B = require 'b' function A.f() B.g() B.x() end return A",
        'b.lua': "local B = {} local A = require 'a' function B.g() A.f() end return B",
        'c.lua': "return require 'd'",
        'd.lua': "return require 'c'",
        'main.lua': "require('c').f() require('d').x.y()",
    })).toEqual({
        'a.lua': "local A = {} local B = require 'b<b.lua>' function A.f() B.g<b.lua B.g>() B.x() end return A",
        'b.lua': "local B = {} local A = require 'a<a.lua>' function B.g() A.f<a.lua A.f>() end return B",
        'c.lua': "return require 'd<d.lua>'",
        'd.lua': "return require 'c<c.lua>'",
        'main.lua': "require('c<c.lua>').f() require('d<d.lua>').x.y()",
    });
});

test('lua engine only links a function through a chain of names within the limit', async () => {
    const count = 3000;
    const chain = Array.from({ length: count }, (_, index) => `t${index + 1} = t${index}`).join(' ');
    const fields = `a = a${'.a'.repeat(count)} a${'.a'.repeat(count)}.f()`;
    const source = `t0 = { f = function() end } ${chain} t99.f() t100.f() t${count}.f() ${fields}`;

    expect(await readLinks(connect(), { 'main.lua': source, 'b.lua': '' })).toEqual({
        'main.lua': source.replace(' t99.f()', ' t99.f<f>()'),
        'b.lua': '',
    });
});

test('lua engine opens and describes the script that a required name leads to', async () => {
    const engine = connect();
    const fileId = await engine.open('game.love', packGame({ 'main.lua': "require 'hump.timer'", 'hump/timer.lua': timer }));
    const main = readRows(await engine.list(fileId)).find(({ name }) => name === 'main.lua')!;
    const { target } = readTokens(await engine.read(fileId, main.key, 'lua')).find(({ length }) => length === 'hump.timer'.length)!;

    expect(await engine.resolve(target!)).toBe(target);
    expect(await engine.describe(target!, 'lua')).toMatchObject({ text: 'timer.lua', container: 'hump', facts: [['format', 'Lua source']] });
});

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine links required scripts between plain source and bytecode like ${name}`, async () => {
        const links = await readLinks(connect(), {
            'main.lua': await compileSource(name, "local Timer = require 'hump.timer' function draw() Timer.after() end").bytes(),
            'plain.lua': "require('hump.timer').after()",
            'hump/timer.lua': await compileSource(name, timer).bytes(),
            'second.lua': await compileSource(name, "Plain = require 'table' function load() Plain.sum() end").bytes(),
            'table.lua': 'local function sum() end return { sum = sum }',
        });

        expect(links['main.lua'].match(/\S+<[^>]*>/g)).toEqual(['require("hump.timer<hump/timer.lua>', 'Timer.after<hump/timer.lua Timer.after>']);
        expect(links['plain.lua']).toBe("require('hump.timer<hump/timer.lua>').after<hump/timer.lua Timer.after>()");
        expect(links['second.lua'].match(/\S+<[^>]*>/g)).toEqual(['require("table<table.lua>', 'Plain.sum<table.lua sum>']);
    });
}

test('lua engine follows `require` again after a canceled search', async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const { signal } = new AbortController();
    const game = packGame({ 'a.lua': "require('b').f()", 'b.lua': 'return { f = function() end }' });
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
    } finally {
        mock.restore();
    }

    expect((await handlers.read(1, 0, 'lua', signal)).value!.targets).toEqual(['1:0', '1:11', '1:12']);
});
