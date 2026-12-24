import { type Document, formatTarget, readTokens } from '#contract/document';
import { readRows } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { files } from './fixture';
import { compileSource, useLuaEngine } from './testing';

const connect = useLuaEngine();

const shapesSource = `
function area() return 1 end
function area() return 2 end
function outer()
    function inner() end
end
register({ draw = function() end, ["fill shape"] = function() end, ["a.b"] = function() end, ["c."] = function() end }, function()
    function listener() end
end)
return function(xarea) return { area = function() return xarea end } end
`;

async function readScript(file: File): Promise<{ fileId: number; names: string[]; note: string; document: Document }> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const { note, ...rows } = await engine.list(fileId);

    return { fileId, names: readRows(rows).map(row => row.name), note, document: await engine.read(fileId, 0, 'lua') };
}

// reads each token as the name of the row that it declares, the text's line up to the token and the token's text
async function readDeclarations(file: File): Promise<[name: string, before: string, text: string][]> {
    const { fileId, names, document } = await readScript(file);
    const targets = names.map((_, key) => formatTarget({ fileId, key }));

    return readTokens(document).map(({ start, length, flags, target }) => {
        expect(modifiersOf(flags)).toEqual(['declaration']);
        const lineStart = document.text.lastIndexOf('\n', start - 1) + 1;

        return [names[targets.indexOf(target!)], document.text.slice(start === 0 ? 0 : lineStart, start), document.text.slice(start, start + length)];
    });
}

for (const file of [files.lua51, files.lua54, files.luajit]) {
    test(`lua engine declares the script of ${file.name} at the text's start and each function at its name`, async () => {
        expect(await readDeclarations(file)).toEqual([
            ['shapes.lua', '', ''],
            ['multiply', 'local function ', 'multiply'],
            ['sum', 'local function ', 'sum'],
            ['Shape.new', 'function Shape.', 'new'],
            ['Shape.area', 'function Shape:', 'area'],
            ['Shape.scale', 'function Shape:', 'scale'],
            ['makeCounter', 'function ', 'makeCounter'],
            ['describe', 'function ', 'describe'],
        ]);
    });
}

for (const [file, script] of [[files.lua51Stripped, 'shapes-stripped.lua'], [files.luajitStripped, 'shapes-jit-stripped.lua']] as const) {
    test(`lua engine declares each function of ${file.name} at the name that the decompiler invents`, async () => {
        expect(await readDeclarations(file)).toEqual([
            [script, '', ''],
            ['fn', 'local function ', 'fn'],
            ['fn2', 'local function ', 'fn2'],
            ['tbl.new', 'function tbl.', 'new'],
            ['tbl.area', 'function tbl:', 'area'],
            ['tbl.scale', 'function tbl:', 'scale'],
            ['makeCounter', 'function ', 'makeCounter'],
            ['describe', 'function ', 'describe'],
        ]);
    });
}

for (const file of Object.values(files)) {
    test(`document of ${file.name} starts with the script's first line and not with a comment`, async () => {
        const { document } = await readScript(file);

        expect(document.text).toStartWith('local ');
        expect(document.text).not.toContain('shapes.lua');
    });
}

test('lua engine declares functions with the same name, nested functions and functions in a table each at its own name', async () => {
    expect(await readDeclarations(compileSource('shapes.luac', shapesSource))).toEqual([
        ['compiled.lua', '', ''],
        ['area', 'function ', 'area'],
        ['area', 'function ', 'area'],
        ['outer', 'function ', 'outer'],
        ['inner', '    function ', 'inner'],
        ['draw', '        ', 'draw'],
        ['fill shape', '        ["', 'fill shape'],
        ['a.b', '        ["', 'a.b'],
        ['c.', '        ["', 'c.'],
        ['listener', '        function ', 'listener'],
        ['area', '        ', 'area'],
    ]);
});

test("lua engine declares a function at its line's start when the text writes the function's name in another way", async () => {
    const file = compileSource('shapes.luac', `return { ['say "hi"'] = function() end, ["2\\nlines"] = function() end }`);

    expect(await readDeclarations(file)).toEqual([
        ['compiled.lua', '', ''],
        ['say "hi"', '', ''],
        ['2\nlines', '', ''],
    ]);
});

test("lua engine declares a function at its line's start when the text escapes a name that ends with a dot", async () => {
    const file = compileSource('shapes.luac', String.raw`return { ["\\."] = function() end, ['say "hi".'] = function() end }`);

    expect(await readDeclarations(file)).toEqual([
        ['compiled.lua', '', ''],
        ['\\.', '', ''],
        ['say "hi".', '', ''],
    ]);
});

test('lua engine declares a function at its name and not in a string before the name', async () => {
    const source = `
t["function area("].area = function() end
t["area = function("].area = function() end
t['["area"] = function('].area = function() end
`;

    expect(await readDeclarations(compileSource('shapes.luac', source))).toEqual([
        ['compiled.lua', '', ''],
        ['area', 't["function area("].', 'area'],
        ['area', 't["area = function("].', 'area'],
        ['area', `t['["area"] = function('].`, 'area'],
    ]);
});

test('lua engine declares functions after letters that take 2 UTF-16 code units at their names', async () => {
    const source = 'title = "😀😀" functions = { ["😀"] = function() end } function area() end';

    expect(await readDeclarations(compileSource('shapes.luac', source))).toEqual([
        ['compiled.lua', '', ''],
        ['😀', '    ["', '😀'],
        ['area', 'function ', 'area'],
    ]);
});

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine declares functions that 1 line of the source has at their own lines in bytecode like ${name}`, async () => {
        const source = 'function first() end second = function() end function t.third() end function t:fourth() return self end';

        expect(await readDeclarations(compileSource(name, source))).toEqual([
            ['compiled.lua', '', ''],
            ['first', 'function ', 'first'],
            ['second', 'function ', 'second'],
            ['t.third', 'function t.', 'third'],
            ['t.fourth', 'function t:', 'fourth'],
        ]);
    });
}

test("lua engine points the declarations of 2 open files at each file's own rows", async () => {
    const engine = connect();
    const fileIds = [await engine.open('first.luac', files.lua51), await engine.open('second.luac', files.lua51)];
    const documents = await Promise.all(fileIds.map(fileId => engine.read(fileId, 0, 'lua')));

    expect(documents.map(({ targets }) => targets)).toEqual(
        fileIds.map(fileId => Array.from({ length: 8 }, (_, key) => formatTarget({ fileId, key }))),
    );
});

test('lua engine writes the document of an empty script', async () => {
    expect(await readDeclarations(compileSource('shapes.luac', ''))).toEqual([['compiled.lua', '', '']]);
});

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine escapes the carriage returns of strings in bytecode like ${name}`, async () => {
        const source = String.raw`return "one\r\ntwo", { ["a\rb"] = "\r" }, "\r\n\r\n]]"`;
        const { document } = await readScript(compileSource(name, source));

        expect(readTokens(document)).toHaveLength(1);
        expect(document.text).toContain(String.raw`"one\r\ntwo"`);
    });
}

// replaces LuaJIT's instruction for `list[key]` with its raw variant, which Lua can't express
async function breakReads(source: string): Promise<File> {
    const bytes = Buffer.from(await compileSource('shapes-jit.luac', source).bytes()).toString('latin1');

    return new File([Buffer.from(bytes.replaceAll('\x38\x02\x01\x00', '\x3b\x02\x01\x00'), 'latin1')], 'damaged.luac');
}

test("lua engine counts the functions that the decompiler can't write as Lua in the file's note", async () => {
    const first = 'function first(list, key) return list[key] end\n';
    const second = 'function second(list, key) return list[key] end\n';
    const { document, note } = await readScript(await breakReads(first));

    expect(note).toBe("1 function isn't complete.");
    expect(document.text).toContain('-- [unluac error] LuaJIT raw table read has no exact Lua source form');
    expect((await readScript(await breakReads(first + second))).note).toBe("2 functions aren't complete.");
    expect((await readScript(files.luajit)).note).toBe('');
});

test("lua engine declares a function that the decompiler can't write as Lua at its name", async () => {
    const source = 'function first(list, key) return list[key] end function second() end';

    expect(await readDeclarations(await breakReads(source))).toEqual([
        ['damaged.lua', '', ''],
        ['first', 'function ', 'first'],
        ['second', 'function ', 'second'],
    ]);
});
