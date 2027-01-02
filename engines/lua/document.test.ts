import { type Document, formatTarget, parseTarget, readTokens } from '#contract/document';
import { readRows } from '#contract/rows';
import { hasModifier, modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { files } from './fixture';
import { breakReads, compileSource, packGame, useLuaEngine } from './testing';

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

// reads each token that declares a row as the row's name, the text's line up to the token and the token's text
async function readDeclarations(file: File): Promise<[name: string, before: string, text: string][]> {
    const { fileId, names, document } = await readScript(file);
    const targets = names.map((_, key) => formatTarget({ fileId, key }));

    const declarations = readTokens(document).filter(({ flags, target }) => targets.includes(target!) && hasModifier(flags, 'declaration'));

    return declarations.map(({ start, length, target }) => {
        const lineStart = document.text.lastIndexOf('\n', start - 1) + 1;

        return [names[targets.indexOf(target!)], document.text.slice(start === 0 ? 0 : lineStart, start), document.text.slice(start, start + length)];
    });
}

// reads each token after the script's own as its text, its kind, `declares` or `uses`, and the name of its row or the
// declaration of its local
async function readNames(file: File): Promise<string[]> {
    const { fileId, names, document } = await readScript(file);

    return readTokens(document).slice(1).map(({ start, length, kind, flags, target }) => {
        const parsed = parseTarget(target!);
        const symbol = 'local' in parsed ? document.locals[parsed.local] : names.find((_, key) => target === formatTarget({ fileId, key }));
        const [modifier, ...others] = modifiersOf(flags);
        expect(others).toEqual([]);

        return `${document.text.slice(start, start + length)} ${kind} ${modifier === 'declaration' ? 'declares' : 'uses'} ${symbol}`;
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
        ['inner', '\tfunction ', 'inner'],
        ['draw', '\t\t', 'draw'],
        ['fill shape', '\t\t["', 'fill shape'],
        ['a.b', '\t\t["', 'a.b'],
        ['c.', '\t\t["', 'c.'],
        ['listener', '\t\tfunction ', 'listener'],
        ['area', '\t\t', 'area'],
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
        ['😀', '\t["', '😀'],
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

    expect(documents.map(({ targets }) => targets.filter(target => !target.startsWith('L:')))).toEqual(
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

// reads the lines of a script's document that start inside a string
async function readStringLines(file: File): Promise<string[] | undefined> {
    const { text, stringLines } = (await readScript(file)).document;

    return stringLines?.map(line => text.split('\n')[line]);
}

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine lists the lines that start inside a long string of bytecode like ${name}`, async () => {
        const source = String.raw`local function show() print("first line of a longer text\n\tindented with a tab\n    with 4 spaces") end show()`;

        expect(await readStringLines(compileSource(name, source))).toEqual(['\tindented with a tab', '    with 4 spaces]])']);
    });
}

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine writes bytecode like ${name} with 1 tab for each level and its tokens on their words`, async () => {
        const source = String.raw`
            function area(width) return width * 2 end
            function show(name) while name do print("first\n\tsecond\n    third", name) name = area(name) end end
        `;
        const file = compileSource(name, source);

        const { text } = (await readScript(file)).document;
        expect(text).toContain('function area(width)\n\treturn width * 2\nend\n');
        expect(text).toContain('\n\twhile name do\n\t\tprint([[first\n\tsecond\n    third]],\n\t\t\tname)\n\t\tname = area(name)\n\tend\nend\n');
        expect(await readNames(file)).toEqual([
            'area function declares area',
            'width parameter declares function area(width)',
            'width parameter uses function area(width)',
            'show function declares show',
            'name parameter declares function show(name)',
            'name parameter uses function show(name)',
            'name parameter uses function show(name)',
            'name parameter uses function show(name)',
            'area function uses area',
            'name parameter uses function show(name)',
        ]);
    });
}

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine keeps the lines inside strings with brackets, comments and code in bytecode like ${name}`, async () => {
        const source = String.raw`
            x = "[[ 1 line"
            y = "a ]]\n    end\n\n    ]=]"
            x["b\n    c"] = 1
            function before() return "--[[\n    d", function() return 2 end end
            function after(value) if value then return "\n    e", "f\r\n    g" end end
        `;
        const file = compileSource(name, source);

        const { text, stringLines } = (await readScript(file)).document;
        const lines = text.split('\n');

        expect(stringLines!.map(line => lines[line])).toEqual(['    end', '', '    ]=]]==]', '    c]] ] = 1', '    d]=], function()']);
        expect(lines.filter((_, line) => !stringLines!.includes(line)).filter(line => line.startsWith(' '))).toEqual([]);
        expect(text).toContain('function before()\n\treturn [=[--[[\n    d]=], function()\n\t\treturn 2\n\tend\nend\n');
        expect(await readNames(file)).toEqual([
            'before function declares before',
            'after function declares after',
            'value parameter declares function after(value)',
            'value parameter uses function after(value)',
        ]);
    });
}

test('lua engine keeps the indentation of plain source', async () => {
    const source = 'if x then\n    y = 1\n  z = [[a\n    b]]\n\tw = 2\nend\n';

    expect((await readScript(packGame({ 'main.lua': source }))).document.text).toBe(source);
});

for (const { place, source, lines } of [
    { place: 'a long string with equals signs', source: 'x = [==[a\n\tb ]]\n\tc]==] y = 1\n\tz = 2', lines: ['\tb ]]', '\tc]==] y = 1'] },
    { place: 'a long string that starts with a line end', source: 'x = [[\n\ta]]\n\ty = 1', lines: ['\ta]]'] },
    { place: 'a string with an escaped line end', source: 'x = "a\\\n\tb" y = \'c\\\n\td\'\n\tz = 2', lines: [`\tb" y = 'c\\`, "\td'"] },
    { place: 'a string with a line end after `\\z`', source: 'x = "a\\z\n\n\tb"\n\ty = 1', lines: ['', '\tb"'] },
    { place: 'the line ends of Windows', source: 'x = [[a\r\n\tb]]\r\n\ty = "c\\\r\n\td"\r\n\tz = 1\r\n', lines: ['\tb]]', '\td"'] },
    { place: 'brackets and a quote in the first line', source: '#!lua [[ "\n\tx = [[a\n\tb]]\n\ty = 1', lines: ['\tb]]'] },
    { place: 'an escaped backslash before the quote', source: 'x = "a\\\\"\n\ty = "b\\\n\tc"\n\tz = 1', lines: ['\tc"'] },
    { place: 'strings on 1 line', source: 'if x then\n\ty = "a" .. [[b]]\nend', lines: undefined },
    { place: 'a comment over several lines', source: '--[[ a\n\tb ]]\nx = [[\n\tc]] --[==[ "d\n\t[[e ]==]\n\ty = 1', lines: ['\tc]] --[==[ "d'] },
]) {
    test(`lua engine lists the lines that start inside a string of plain source with ${place}`, async () => {
        expect(await readStringLines(packGame({ 'main.lua': source }))).toEqual(lines);
    });
}

test("lua engine counts the functions that the decompiler can't write as Lua in the file's note", async () => {
    const first = 'function first(list, key) return list[key] end\n';
    const second = 'function second(list, key) return list[key] end\n';
    const { document, note } = await readScript(await breakReads(first));

    expect(note).toBe("1 function isn't complete");
    expect(document.text).toContain('-- [unluac error] LuaJIT raw table read has no exact Lua source form');
    expect((await readScript(await breakReads(first + second))).note).toBe("2 functions aren't complete");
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

for (const [name, file] of [
    ['bytecode of Lua 5.1', files.lua51],
    ['bytecode of Lua 5.4', files.lua54],
    ['bytecode of LuaJIT', files.luajit],
    ['plain source', packGame({ 'shapes.lua': await Bun.file(fileURLToPath(new URL('fixture/src/shapes.lua', import.meta.url))).text() })],
] as const) {
    test(`lua engine links the parameters, locals and local functions of ${name} to their declarations`, async () => {
        const names = await readNames(file);

        expect(names.slice(0, 2)).toEqual(['Shape local declares local Shape = {}', 'Shape local uses local Shape = {}']);
        expect(names.filter(shown => /^(?:left|multiply|count|amount) /.test(shown))).toEqual([
            'multiply function declares multiply',
            'left parameter declares local function multiply(left, right)',
            'left parameter uses local function multiply(left, right)',
            'multiply function uses multiply',
            'count parameter declares function makeCounter(count)',
            'count parameter uses function makeCounter(count)',
            'count parameter uses function makeCounter(count)',
            'count parameter uses function makeCounter(count)',
            'amount local declares for name, amount in pairs(corners)',
            'amount local uses for name, amount in pairs(corners)',
        ]);
    });
}

test('lua engine links the names in bytecode of Lua 5.4 with a `<close>` local', async () => {
    const source = 'local function f(a) return a end local y <close> = f(nil) return f(y)';
    const file = compileSource('shapes-5.4.luac', source);

    expect((await readScript(file)).document.text).toContain('local y <close> = ');
    expect(await readNames(file)).toEqual([
        'f function declares f',
        'a parameter declares local function f(a)',
        'a parameter uses local function f(a)',
        'y local declares local y = f(nil)',
        'f function uses f',
        'f function uses f',
        'y local uses local y = f(nil)',
    ]);
});

for (const file of [files.lua51Stripped, files.luajitStripped]) {
    test(`lua engine links the names that the decompiler invents for ${file.name}`, async () => {
        const names = await readNames(file);

        expect(names.filter(shown => shown.startsWith('fn '))).toEqual(['fn function declares fn', 'fn function uses fn']);
        expect(names.slice(0, 2)).toEqual(['tbl local declares local tbl = {}', 'tbl local uses local tbl = {}']);
    });
}

for (const { place, source, names } of [
    {
        place: 'a local function in its body and after its declaration',
        source: 'print(f) local function f() return f end print(f)',
        names: ['f function declares f', 'f function uses f', 'f function uses f'],
    },
    {
        place: 'a local that gets a function in its declaration',
        source: 'local f = function() end f()',
        names: ['f function declares f', 'f function uses f'],
    },
    {
        place: 'a local declared without a value that gets 1 function in a `function` statement',
        source: 'local f local function g() f() end function f() end return f, g',
        names: ['f function uses f', 'g function declares g', 'f function uses f', 'f function declares f', 'f function uses f', 'g function uses g'],
    },
    {
        place: 'a local declared without a value that gets 1 function in an assignment',
        source: 'local f f = function() end f()',
        names: ['f function uses f', 'f function declares f', 'f function uses f'],
    },
    {
        place: 'a local declared without a value that gets 2 functions',
        source: 'local f function f() end f = function() end f()',
        names: ['f local declares local f', 'f function declares f', 'f function declares f', 'f local uses local f'],
    },
    {
        place: 'a local declared with another value that gets a function',
        source: 'local f = print function f() end f()',
        names: ['f local declares local f = print', 'f function declares f', 'f local uses local f = print'],
    },
    {
        place: 'a parameter that gets a function',
        source: 'function g(f) f = function() end f() end',
        names: ['g function declares g', 'f parameter declares function g(f)', 'f function declares f', 'f parameter uses function g(f)'],
    },
    {
        // the first other name declares the local because the function's own token is at the local's declaration
        place: 'a local function that gets a second function',
        source: 'local function f() end f = function() end f() f()',
        names: [
            'f function declares f',
            'f function declares f',
            'f local declares local function f()',
            'f local uses local function f()',
        ],
    },
    {
        place: 'the table of a function',
        source: 'local T = {} function T.f() end function T:g() self.f() end T.f()',
        names: [
            'T local declares local T = {}',
            'T local uses local T = {}',
            'f function declares T.f',
            'T local uses local T = {}',
            'g function declares T.g',
            'f function uses T.f',
            'T local uses local T = {}',
            'f function uses T.f',
        ],
    },
    {
        place: 'a local after a carriage return',
        source: 'local x = 1\r\nlocal y = x\rprint(y)',
        names: ['x local declares local x = 1', 'y local declares local y = x', 'x local uses local x = 1', 'y local uses local y = x'],
    },
    {
        place: 'letters outside ASCII after a `#` line',
        source: '#!/usr/bin/lua\nlocal größe = "😀" print("✓", größe)',
        names: ['größe local declares local größe = "😀"', 'größe local uses local größe = "😀"'],
    },
]) {
    test(`lua engine writes the tokens of ${place}`, async () => {
        expect(await readNames(packGame({ 'main.lua': source }))).toEqual(names);
    });
}

test("lua engine only sends the declarations of the locals that a document's tokens point at", async () => {
    const source = 'local function f() end local function g() end function g() end local x = f() return x';
    const { document } = await readScript(packGame({ 'main.lua': source }));

    expect(document.locals).toEqual(['local x = f()']);
});

test("lua engine only declares the functions of a script that doesn't parse or is too deep for the stack", async () => {
    const engine = connect();
    const game = packGame({
        'broken.lua': 'local x = 1 print(x',
        'deep.lua': `local x = 1 function f() end x = ${'x + '.repeat(100000)}x`,
        'main.lua': 'local x = 1',
    });
    const fileId = await engine.open('game.love', game);
    const rows = readRows(await engine.list(fileId));
    const scripts = rows.filter(({ kind }) => kind === 'resource');
    const documents = await Promise.all(scripts.map(({ key }) => engine.read(fileId, key, 'lua')));

    expect(documents.map(document => readTokens(document).map(({ kind, length }) => `${kind} ${length}`))).toEqual([
        ['resource 0'],
        ['resource 0', 'function 1'],
        ['resource 0', 'local 1'],
    ]);
});
