import { type Document, readTokens, type Token } from '#contract/document';
import { readRows } from '#contract/rows';
import { hasModifier } from '#contract/symbols';
import { expect, mock, spyOn, test } from 'bun:test';
import * as luaparse from 'luaparse';
import { fileURLToPath } from 'node:url';
import { files } from './fixture';
import { listSourceFunctions } from './syntax';
import { compileSource, packGame, useLuaEngine } from './testing';

const connect = useLuaEngine();
const shapes = await Bun.file(fileURLToPath(new URL('fixture/src/shapes.lua', import.meta.url))).text();

function listNames(text: string): string[] {
    return listSourceFunctions(text).map(({ name }) => name);
}

// opens an archive with only the script `main.lua` and returns the script's document and the rows
async function openSource(source: string | Uint8Array) {
    const engine = connect();
    const fileId = await engine.open('game.love', packGame({ 'main.lua': source }));
    const rows = readRows(await engine.list(fileId));

    return { engine, fileId, rows, document: await engine.read(fileId, 0, 'lua') };
}

// reads the tokens at the functions' names in the functions' declarations
function readFunctionTokens(document: Document): Token[] {
    return readTokens(document).filter(({ kind, flags }) => kind === 'function' && hasModifier(flags, 'declaration'));
}

// reads the name and the parent of each function's row, with 0 for the script's row
async function readFunctions(file: File): Promise<[name: string, parent: number][]> {
    const engine = connect();
    const rows = readRows(await engine.list(await engine.open(file.name, file)));

    return rows.slice(1).map(({ name, parent }) => [name, parent]);
}

for (const { source, name, declaration, shown } of [
    { source: 'local function sum(a) end return sum', name: 'sum', declaration: 'local function sum(a)', shown: 'sum' },
    { source: 'function sum(...) end', name: 'sum', declaration: 'function sum(...)', shown: 'sum' },
    { source: 'function Shape.new() end', name: 'Shape.new', declaration: 'function Shape.new()', shown: 'new' },
    { source: 'function Shape:area() end', name: 'Shape.area', declaration: 'function Shape:area()', shown: 'area' },
    { source: 'function a.b.c:d() end', name: 'a.b.c.d', declaration: 'function a.b.c:d()', shown: 'd' },
    { source: 'local f = function() end return f', name: 'f', declaration: 'local f = function()', shown: 'f' },
    { source: 'f = function() end', name: 'f', declaration: 'f = function()', shown: 'f' },
    { source: 'a.b = function() end', name: 'a.b', declaration: 'a.b = function()', shown: 'b' },
    { source: 'x[1].b.c = function() end', name: 'c', declaration: 'x[1].b.c = function()', shown: 'c' },
    { source: 't["x"] = function() end', name: 't.x', declaration: 't["x"] = function()', shown: 'x' },
    { source: 't["a"].b[ [[c]] ] = function() end', name: 't.a.b.c', declaration: 't["a"].b[ [[c]] ] = function()', shown: 'c' },
    { source: 't["a b"][("c")] = function() end', name: 'c', declaration: 't["a b"][("c")] = function()', shown: 'c' },
    { source: 'return { 1, name = function() end }', name: 'name', declaration: 'name = function()', shown: 'name' },
    { source: 'return { 1, ["a b"] = function() end }', name: 'a b', declaration: '["a b"] = function()', shown: 'a b' },
    { source: `return { ['say "hi"'] = function() end }`, name: 'say "hi"', declaration: `['say "hi"'] = function()`, shown: 'say "hi"' },
    {
        source: String.raw`return { ["\65\tb"] = function() end }`,
        name: 'A\tb',
        declaration: String.raw`["\65\tb"] = function()`,
        shown: String.raw`\65\tb`,
    },
    { source: 'return { [ [=[a b]=] ] = function() end }', name: 'a b', declaration: '[ [=[a b]=] ] = function()', shown: 'a b' },
    // a token can't cover a line end
    { source: 'return { [ [[\na\nb]] ] = function() end }', name: 'a\nb', declaration: '[ [[\na\nb]] ] = function()', shown: '' },
]) {
    test(`lua engine finds the name and the declaration of the function in plain source like ${JSON.stringify(source)}`, async () => {
        const { engine, rows, document } = await openSource(source);
        const [token] = readFunctionTokens(document);

        expect(rows.map(row => row.name)).toEqual(['main.lua', name]);
        expect(document.text.slice(token.start, token.start + token.length)).toBe(shown);
        expect(await engine.describe(token.target!, 'lua')).toEqual({ text: declaration, container: 'main.lua', facts: [], missingFile: null });
        expect(await readFunctions(compileSource('shapes.luac', source))).toEqual([[name, 0]]);
    });
}

test("lua engine doesn't list a function of plain source that isn't at a name", () => {
    expect(listNames(`
register(function() end)
t[1], t[key] = function() end, function() end
t["a b"], t["end"], t["größe"], t[""] = function() end, function() end, function() end, function() end
f = ready and function() end
local g = memoize(function() end)
local h, i = 1
local j = 1, function() end
return function() end, { function() end, [1] = function() end, [key] = function() end, [a.b] = function() end, [""] = function() end }
`)).toEqual([]);
});

test('lua engine lists the functions of plain source with the names and parents of the compiled source', async () => {
    const nested = `
function outer()
    function inner() end
    register(function()
        function handler() end
        return { ["a b"] = function() local deep = function() end return deep end }
    end)
end
register(function()
    function listener() end
end)
function last() end
`;

    expect(await readFunctions(packGame({ 'shapes.lua': shapes }))).toEqual(await readFunctions(files.lua51));
    expect(await readFunctions(packGame({ 'main.lua': nested }))).toEqual(await readFunctions(compileSource('shapes.luac', nested)));
    expect(await readFunctions(packGame({ 'main.lua': nested }))).toEqual([
        ['outer', 0],
        ['inner', 1],
        ['handler', 1],
        ['a b', 1],
        ['deep', 4],
        ['listener', 0],
        ['last', 0],
    ]);
});

test('lua engine declares the functions of 1 assignment at their names', async () => {
    const source = 'first, second = function(a) function inner() end end, function(b) end';
    const { engine, rows, document } = await openSource(source);
    const tokens = readFunctionTokens(document);
    const declared = tokens.map(({ start, length }) => document.text.slice(start, start + length));
    const described = await Promise.all(tokens.map(({ target }) => engine.describe(target!, 'lua')));

    expect(rows.map(({ name, parent }) => [name, parent])).toEqual([['main.lua', -1], ['first', 0], ['inner', 1], ['second', 0]]);
    expect(declared).toEqual(['first', 'second', 'inner']);
    // leaves out the first function, which is between the name and the second function
    expect(described.map(description => description!.text)).toEqual(['first, second = function(a)', 'function(b)', 'function inner()']);
});

test('lua engine describes a function of plain source up to the parenthesis after its parameters', async () => {
    const source = `
function wide(
    first, -- the first (or only) value
    second --[=[ optional :) ]] ]=]
)
end
f = function --[[ (a) ]] () end
`;
    const { engine, document } = await openSource(source);
    const described = await Promise.all(readFunctionTokens(document).map(({ target }) => engine.describe(target!, 'lua')));

    expect(described.map(description => description!.text)).toEqual([
        source.slice(1, source.indexOf('\n)') + 2),
        'f = function --[[ (a) ]] ()',
    ]);
});

test("lua engine lists a string in a function of plain source with the function's row", async () => {
    const { engine, fileId, rows } = await openSource(`
print("script")
function outer()
    register("outer", function() print("nameless") end)
    local inner = function() return "inner" end
    return "outer again"
end
return { ["a b"] = function() return "table" end }, "last"
`);
    const strings = await engine.listStrings(fileId);

    expect(strings.map(({ text, user }) => [text, rows[parseInt(user!.split(':')[1], 16)].name])).toEqual([
        ['script', 'main.lua'],
        ['outer', 'outer'],
        ['nameless', 'outer'],
        ['inner', 'inner'],
        ['outer again', 'outer'],
        ['a b', 'main.lua'],
        ['table', 'a b'],
        ['last', 'main.lua'],
    ]);
});

test('lua engine keeps the places of the functions after a `#!` line and letters outside ASCII', async () => {
    const { document } = await openSource('#!/usr/bin/env "löve" 😀\nlocal title = "😀 ✓" --[[ é ]] function größe() end');
    const [{ start, length }] = readFunctionTokens(document);

    expect(document.text.slice(start - 'function '.length, start + length)).toBe('function größe');
});

test('lua engine lists the functions of plain source for LuaJIT, Lua 5.3 and Lua 5.4', () => {
    expect(listNames('for i = 1, 3 do goto continue ::continue:: end local x = 1LL local goto = 1 function first() end')).toEqual(['first']);
    expect(listNames('local x = 7 // 2 & 3 | 1 << 2 ~ 1 function second() end')).toEqual(['second']);
    expect(listNames('local x <const>, third <const> = 1, function() end')).toEqual(['third']);
});

test("lua engine lists a script that doesn't parse without functions beside a script that does", async () => {
    const engine = connect();
    const game = packGame({ 'broken.lua': 'function first() end\nfunction second( end\n', 'main.lua': 'function third() end\n' });
    const fileId = await engine.open('game.love', game);
    const { note, ...rows } = await engine.list(fileId);

    expect(readRows(rows).map(({ name, parent }) => [name, parent])).toEqual([['broken.lua', -1], ['main.lua', -1], ['third', 1]]);
    expect((await engine.read(fileId, 0, 'lua')).text).toBe('function first() end\nfunction second( end\n');
    expect(note).toBe('');
});

test('lua engine lists a script without functions when its expressions are too deep for the parser', () => {
    expect(listNames(`function first() end x = ${'a..'.repeat(200000)}a`)).toEqual([]);
});

test('lua engine only lists the functions of plain source up to 2 MB', () => {
    const source = 'function first() end\n--';
    const limit = 2 * 1024 * 1024;

    expect(listNames(source.padEnd(limit, ' '))).toEqual(['first']);
    expect(listNames(source.padEnd(limit + 1, ' '))).toEqual([]);
});

for (const firstLine of ['# starts the game', '#', '#!\u2028"']) {
    test(`lua engine finds the functions of plain source after the first line ${JSON.stringify(firstLine)}`, async () => {
        const { rows, document } = await openSource(`${firstLine}\nfunction first() end\nlocal x = 7 // 2`);
        const [{ start, length }] = readFunctionTokens(document);

        expect(rows.map(row => row.name)).toEqual(['main.lua', 'first']);
        expect(document.text.slice(start - 'function '.length, start + length)).toBe('function first');
    });
}

test('lua engine declares a function of plain source with mixed line ends and a broken byte at its name', async () => {
    const source = Buffer.from('local a = 1\r\nlocal b = 2\r--[[\n\r]] function gr\xf6\xdfe()\r\nend', 'latin1');
    const { rows, document } = await openSource(source);
    const [{ start, length }] = readFunctionTokens(document);

    expect(rows[1].name).toBe('gr\ufffd\ufffde');
    expect(document.text.slice(start - 'function '.length, start + length)).toBe('function gr\ufffd\ufffde');
});

test('lua engine finds the functions of plain source in parentheses and in the expression before a name', async () => {
    const { rows, document } = await openSource('({ inner = function() return "a" end }).outer = (function() return "b" end)');
    const declared = readFunctionTokens(document).map(({ start, length }) => document.text.slice(start, start + length));

    expect(rows.map(({ name, parent }) => [name, parent])).toEqual([['main.lua', -1], ['inner', 0], ['outer', 0]]);
    expect(declared).toEqual(['inner', 'outer']);
});

test('lua engine reads plain source cut off after any character', () => {
    for (let length = 0; length < shapes.length; length++) {
        const text = shapes.slice(0, length);

        for (const { name, start, nameStart, parametersEnd, end } of listSourceFunctions(text)) {
            expect(name).not.toBe('');
            expect(nameStart).toBeGreaterThanOrEqual(start);
            expect(text[parametersEnd - 1]).toBe(')');
            expect(text.slice(parametersEnd, end)).toEndWith('end');
        }
    }
});

test('lua engine opens an archive with a script too deep for the parser and lists the functions of the next script', async () => {
    const engine = connect();
    const game = packGame({ 'deep.lua': `x = ${'{'.repeat(200000)}`, 'main.lua': 'function first() end' });
    const rows = readRows(await engine.list(await engine.open('game.love', game)));

    expect(rows.map(({ name, parent }) => [name, parent])).toEqual([['deep.lua', -1], ['main.lua', -1], ['first', 1]]);
});

test("lua engine lists a script without functions when Firefox's stack is too small for the parser", () => {
    const overflow = Object.assign(new Error('too much recursion'), { name: 'InternalError' });
    spyOn(luaparse, 'parse').mockImplementation(() => {
        throw overflow;
    });

    try {
        expect(listNames('function first() end')).toEqual([]);
    } finally {
        mock.restore();
    }
});

test("lua engine doesn't hide another error of the parser", () => {
    spyOn(luaparse, 'parse').mockImplementation(() => {
        throw new TypeError('The parser is broken.');
    });

    try {
        expect(() => listNames('function first() end')).toThrow('The parser is broken.');
    } finally {
        mock.restore();
    }
});
