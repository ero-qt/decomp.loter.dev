import { findRow, missingView } from '#contract/checking';
import { formatTarget } from '#contract/document';
import type { Description, Engine } from '#contract/engine';
import { EngineError } from '#contract/reply';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { files } from './fixture';
import { compileSource, packGame, replaceSourceName, useLuaEngine } from './testing';

const connect = useLuaEngine();

const declarationsSource = `
local function helper(first, second) end
function outer()
    function inner() return helper end
end
t["a key"].draw = function(self, ...) end
return {
    __call = function(...) end,
    ["a b"] = function() end,
    ['say "hi"'] = function(name) end,
    ["2(\\nlines"] = function(key) end,
}
`;

// opens the file and returns the function that finds the target of the row with a path, like `shapes.lua.Shape.area`
async function openFile(engine: Engine, file: File): Promise<(path: string) => string> {
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    return path => formatTarget({ fileId, key: findRow(rows, path, file.name).key });
}

for (const file of [files.lua51, files.lua54, files.luajit]) {
    test(`lua engine describes the methods and functions of ${file.name} with their declarations, scripts and source lines`, async () => {
        const engine = connect();
        const targetOf = await openFile(engine, file);

        expect(await engine.describe(targetOf('shapes.lua.Shape.area'), 'lua')).toEqual({
            text: 'function Shape:area()',
            container: 'shapes.lua',
            facts: [['lines', '24-26']],
            missingFile: null,
        });
        expect(await engine.describe(targetOf('shapes.lua.multiply'), 'lua')).toEqual({
            text: 'local function multiply(left, right)',
            container: 'shapes.lua',
            facts: [['lines', '7-9']],
            missingFile: null,
        });
    });
}

test('lua engine describes nested functions, assigned functions and functions in a table without the code before them', async () => {
    const engine = connect();
    const targetOf = await openFile(engine, compileSource('shapes.luac', declarationsSource));
    const describe = async (path: string) => {
        const { text, container } = (await engine.describe(targetOf(`compiled.lua.${path}`), 'lua'))!;

        return [text, container];
    };

    expect(await describe('outer.inner')).toEqual(['function inner()', 'outer']);
    expect(await describe('draw')).toEqual(['draw = function(self, ...)', 'compiled.lua']);
    expect(await describe('__call')).toEqual(['__call = function(...)', 'compiled.lua']);
    expect(await describe('a b')).toEqual(['["a b"] = function()', 'compiled.lua']);
    // leaves out the keys that the text writes with single quotes or on 2 lines
    expect(await describe('say "hi"')).toEqual(['function(name)', 'compiled.lua']);
    expect(await describe('2(\nlines')).toEqual(['function(key)', 'compiled.lua']);
});

test('lua engine describes a function with every parameter when the text writes the parameters on more than 1 line', async () => {
    const engine = connect();
    const parameters = Array.from({ length: 40 }, (_, index) => `parameter${index}`);
    const targetOf = await openFile(engine, compileSource('shapes.luac', `function wide(${parameters.join(', ')}) end`));
    const { text } = (await engine.describe(targetOf('compiled.lua.wide'), 'lua'))!;

    expect(text.split(/,\s+/)).toEqual(['function wide(parameter0', ...parameters.slice(1, -1), 'parameter39)']);
});

test('lua engine gives 1 line for a function on 1 line of the source and no lines when LuaJIT stripped them', async () => {
    const engine = connect();
    const readFacts = async (file: File, path: string) => (await engine.describe((await openFile(engine, file))(path), 'lua'))!.facts;

    expect(await readFacts(compileSource('shapes.luac', '\nfunction area() return 1 end'), 'compiled.lua.area')).toEqual([['line', '2']]);
    expect(await readFacts(files.lua51Stripped, 'shapes-stripped.lua.tbl.area')).toEqual([['lines', '24-26']]);
    expect(await readFacts(files.luajitStripped, 'shapes-jit-stripped.lua.tbl.area')).toEqual([]);
});

test('lua engine gives the first line of a LuaJIT function on 1 or 2 lines and both ends of a longer one', async () => {
    const engine = connect();
    const readFacts = async (source: string) => {
        const targetOf = await openFile(engine, compileSource('shapes-jit.luac', source));

        return (await engine.describe(targetOf('compiled.lua.area'), 'lua'))!.facts;
    };

    expect(await readFacts('\nfunction area() return 1 end')).toEqual([['first line', '2']]);
    expect(await readFacts('\nfunction area()\nreturn 1 end')).toEqual([['first line', '2']]);
    expect(await readFacts('\nfunction area()\nreturn 1\nend')).toEqual([['lines', '2-4']]);
});

test('lua engine describes a function in a function without a name with the nearest function around it that has a name', async () => {
    const engine = connect();
    const source = 'function outer() register(function() function inner(value) end end) end';
    const targetOf = await openFile(engine, compileSource('shapes.luac', source));

    expect(await engine.describe(targetOf('compiled.lua.outer.inner'), 'lua')).toMatchObject({ text: 'function inner(value)', container: 'outer' });
});

const scripts: { file: File; script: string; facts: Description['facts'] }[] = [
    { file: files.lua51, script: 'shapes.lua', facts: [['format', 'Lua 5.1'], ['source', 'shapes.lua']] },
    { file: files.lua51Stripped, script: 'shapes-stripped.lua', facts: [['format', 'Lua 5.1']] },
    { file: files.lua54, script: 'shapes.lua', facts: [['format', 'Lua 5.4'], ['source', 'shapes.lua']] },
    { file: files.luajit, script: 'shapes.lua', facts: [['format', 'LuaJIT'], ['source', 'shapes.lua']] },
    { file: files.luajitStripped, script: 'shapes-jit-stripped.lua', facts: [['format', 'LuaJIT']] },
];

for (const { file, script, facts } of scripts) {
    test(`lua engine describes the script of ${file.name} with its bytecode format${facts.length > 1 ? ' and source' : ''}`, async () => {
        const engine = connect();
        const targetOf = await openFile(engine, file);

        expect(await engine.describe(targetOf(script), 'lua')).toEqual({ text: script, container: null, facts, missingFile: null });
    });
}

test("lua engine describes a script with the whole path of its source, and without a source that isn't a file", async () => {
    const engine = connect();
    const readSource = async (name: string, script: string) => {
        const targetOf = await openFile(engine, await replaceSourceName(files.lua51, name));

        return (await engine.describe(targetOf(script), 'lua'))!.facts[1];
    };

    expect(await readSource('@src/ab.lua', 'ab.lua')).toEqual(['source', 'src/ab.lua']);
    expect(await readSource('=src/ab.lua', 'compiled.lua')).toBeUndefined();
});

test("lua engine describes an archive's folder, scripts and functions and resolves each to itself", async () => {
    const engine = connect();
    const bytes = await files.lua51.bytes();
    const targetOf = await openFile(engine, packGame({ 'main.lua': 'return 1', 'libs/hump/shapes.luac': bytes }));
    const targets = ['main.lua', 'libs/hump', 'libs/hump.shapes.lua', 'libs/hump.shapes.lua.Shape.area'].map(targetOf);

    expect(await Promise.all(targets.map(target => engine.describe(target, 'lua')))).toEqual([
        { text: 'main.lua', container: null, facts: [['format', 'Lua source']], missingFile: null },
        { text: 'libs/hump', container: null, facts: [], missingFile: null },
        { text: 'shapes.lua', container: 'libs/hump', facts: [['format', 'Lua 5.1'], ['source', 'shapes.lua']], missingFile: null },
        { text: 'function Shape:area()', container: 'shapes.lua', facts: [['lines', '24-26']], missingFile: null },
    ]);
    expect(await Promise.all(targets.map(target => engine.resolve(target)))).toEqual(targets);
});

test("lua engine describes an archive's section of other files and a file in it and resolves each to itself", async () => {
    const engine = connect();
    const game = packGame({ 'main.lua': await files.lua51.bytes(), 'sounds/jump.ogg': new Uint8Array(12345) });
    const targetOf = await openFile(engine, game);
    const targets = ['Resources', 'Resources.sounds/jump.ogg', 'main.lua.Shape.area'].map(targetOf);

    expect(await Promise.all(targets.map(target => engine.describe(target, 'lua')))).toEqual([
        { text: 'Resources', container: null, facts: [], missingFile: null },
        { text: 'sounds/jump.ogg', container: null, facts: [['size', '12,345 bytes']], missingFile: null },
        { text: 'function Shape:area()', container: 'main.lua', facts: [['lines', '24-26']], missingFile: null },
    ]);
    expect(await Promise.all(targets.map(target => engine.resolve(target)))).toEqual(targets);
});

test("lua engine doesn't describe or resolve a local, a symbol outside the open files, an unknown row or a closed file's row", async () => {
    const engine = connect();
    const targetOf = await openFile(engine, files.lua51);
    const area = targetOf('shapes.lua.Shape.area');
    const fileId = Number(area.split(':')[0]);

    expect(await engine.resolve(area)).toBe(area);
    for (const target of ['L:0', '|print', formatTarget({ fileId, key: 8 }), formatTarget({ fileId: fileId + 1, key: 0 })]) {
        expect([target, await engine.describe(target, 'lua'), await engine.resolve(target)]).toEqual([target, null, null]);
    }

    await engine.close(fileId);

    expect(await engine.describe(area, 'lua')).toBeNull();
    expect(await engine.resolve(area)).toBeNull();
});

test('lua engine refuses to describe a symbol or find its references in an unknown view', async () => {
    const engine = connect();
    const target = (await openFile(engine, files.lua51))('shapes.lua.Shape.area');
    const refusal = new EngineError("The Lua engine doesn't have the view ?.");

    await expect(engine.describe(target, missingView)).rejects.toThrow(refusal);
    await expect(engine.findReferences(target, missingView)).rejects.toThrow(refusal);
    expect(await engine.findReferences(target, 'lua')).toEqual([]);
});
