import { parseTarget } from '#contract/document';
import { readRows, type Row } from '#contract/rows';
import { expect, test } from 'bun:test';
import { files } from './fixture';
import { listStrings } from './strings';
import { breakReads, compileSource, useLuaEngine } from './testing';

const connect = useLuaEngine();

// reads each string of the file with the name of the row that uses the string
async function readStrings(file: File): Promise<[text: string, user: string][]> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    return (await engine.listStrings(fileId)).map(({ text, user }) => {
        const { key } = parseTarget(user!) as { fileId: number; key: number };

        return [text, rows[key].name];
    });
}

async function readTexts(source: string, name = 'shapes.luac'): Promise<string[]> {
    return (await readStrings(compileSource(name, source))).map(([text]) => text);
}

for (const { file, script, sum } of [
    { file: files.lua51, script: 'shapes.lua', sum: 'sum' },
    { file: files.lua51Stripped, script: 'shapes-stripped.lua', sum: 'fn2' },
    { file: files.lua54, script: 'shapes.lua', sum: 'sum' },
    { file: files.luajit, script: 'shapes.lua', sum: 'sum' },
    { file: files.luajitStripped, script: 'shapes-jit-stripped.lua', sum: 'fn2' },
]) {
    test(`lua engine lists the strings of ${file.name} with the function that uses each`, async () => {
        expect(await readStrings(file)).toEqual([
            ['héllo ✓', script],
            ['#', sum],
            ['half perimeter: ', 'describe'],
            [': ', 'describe'],
            ['\n', 'describe'],
        ]);
    });
}

for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
    test(`lua engine lists the texts of quoted strings, long strings and escapes in bytecode like ${name}`, async () => {
        const texts = [
            'plain',
            'has "double" quotes',
            `it's "both"`,
            'C:\\new\\',
            'tab\tline\r\nend',
            '\x001\x07\x7f',
            'first\nsecond "quoted" \\n',
            ']]\n]=]\nlong',
            '\n\nstarts with line ends',
            '-- no comment',
            '--[[ no comment ]]',
            '[[no long string]]',
        ];
        // writes each character of the source's strings as an escape of 3 digits
        const literals = texts.map(text => `"${[...text].map(character => `\\${String(character.charCodeAt(0)).padStart(3, '0')}`).join('')}"`);

        expect(await readTexts(`print(${literals.join(', ')})`, name)).toEqual(texts);
    });

    test(`lua engine reads the bytes of a string as UTF-8 with a mark for each broken byte in bytecode like ${name}`, async () => {
        const source = String.raw`print("h\195\169llo \226\156\147", "h\195\169llo \226\156\147 \128!", "\239\187\191\240\159\152\128\255")`;

        expect(await readTexts(source, name)).toEqual(['héllo ✓', 'héllo ✓ \ufffd!', '\ufeff😀\ufffd']);
    });
}

test('lua engine lists a string in a function without a name with the nearest function around it that has a name', async () => {
    const source = `
register("before", function() print("in the script") end, "after")
function outer()
    print("first")
    function inner() print("inside") end
    register(function() print("nested") end)
    return "last"
end
t["a key"].area = function() print("area") end
register({ ["a b"] = function() print("a b's") end, ["2\\nlines"] = function() print("lines'") end, "item" }, "end")
`;

    expect(await readStrings(compileSource('shapes.luac', source))).toEqual([
        ['before', 'compiled.lua'],
        ['in the script', 'compiled.lua'],
        ['after', 'compiled.lua'],
        ['first', 'outer'],
        ['inside', 'inner'],
        ['nested', 'outer'],
        ['last', 'outer'],
        ['a key', 'compiled.lua'],
        ['area', 'area'],
        ['a b', 'compiled.lua'],
        ["a b's", 'a b'],
        ['2\nlines', 'compiled.lua'],
        ["lines'", '2\nlines'],
        ['item', 'compiled.lua'],
        ['end', 'compiled.lua'],
    ]);
});

test('lua engine lists the strings after the end of an inner function with the function around them', async () => {
    const source = `
function outer()
    function middle()
        function inner() print("inner end)") end
    end
    print("outer")
    register(function() print("function(") end)("between", function() print("(") end)
end
function last() t["key end"] = "value" end
print("script")
`;

    for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
        expect(await readStrings(compileSource(name, source))).toEqual([
            ['inner end)', 'inner'],
            ['outer', 'outer'],
            ['function(', 'outer'],
            ['between', 'outer'],
            ['(', 'outer'],
            ['key end', 'last'],
            ['value', 'last'],
            ['script', 'compiled.lua'],
        ]);
    }
});

test('lua engine lists long strings that the text writes as keys or with equals signs in the brackets', async () => {
    const source = String.raw`t["k\ny]"] = "a\nb]" u = { ["x\n]=]"] = "c\n]]" }`;

    for (const name of ['shapes.luac', 'shapes-5.4.luac', 'shapes-jit.luac']) {
        expect(await readTexts(source, name)).toEqual(['k\ny]', 'a\nb]', 'x\n]=]', 'c\n]]']);
    }
});

test("lua engine doesn't list the names of globals and fields as strings", async () => {
    expect(await readTexts('print(config.name, config["title"]) config.size = { width = "wide" }')).toEqual(['wide']);
});

test("lua engine lists a string once for each function that uses it and doesn't list an empty string", async () => {
    const source = 'print("a", "", "a", [[]]) function first() print("a", "a") end function second() print("a") end print("a")';

    expect(await readStrings(compileSource('shapes.luac', source))).toEqual([
        ['a', 'compiled.lua'],
        ['a', 'first'],
        ['a', 'second'],
    ]);
});

test('lua engine cuts a long string at 1,000 characters with a mark', async () => {
    // the byte 255 makes the text write every letter outside ASCII as escapes
    const checks = String.raw`\226\156\147`.repeat(1500);

    expect(await readTexts(`print("${'x'.repeat(1000)}", "${'x'.repeat(1001)}", "${checks}\\255")`)).toEqual([
        'x'.repeat(1000),
        `${'x'.repeat(999)}…`,
        `${'✓'.repeat(999)}…`,
    ]);
});

test('lua engine lists the first 50,000 strings', async () => {
    // puts 100 strings into each call because a Lua function has a limit of constants
    const calls = Array.from({ length: 510 }, (_, call) => {
        const strings = Array.from({ length: 100 }, (_, index) => `"${call * 100 + index}"`);

        return `(function() print(${strings.join(', ')}) end)()`;
    });
    const texts = await readTexts(calls.join('\n;'));

    expect([texts.length, texts[0], texts.at(-1)]).toEqual([50000, '0', '49999']);
});

test("lua engine lists the strings of functions that the decompiler can't write as Lua", async () => {
    const source = 'function first(list, key) print("first") return list[key] end function second() print("second") end';

    expect(await readStrings(await breakReads(source))).toEqual([
        ['first', 'first'],
        ['second', 'second'],
    ]);
});

// lists the texts of the strings in a decompiled text without functions
function listTexts(text: string): string[] {
    const rows: Row[] = [{ kind: 'resource', flags: 0, key: 0, name: 'shapes.lua', detail: '', parent: -1, hiddenViews: 0 }];
    const declarations = [{ start: 0, nameStart: 0, nameLength: 0, parametersStart: 0, end: text.length }];

    return listStrings(1, { text, rows, declarations }).map(string => string.text);
}

test("lua engine skips the decompiler's comments and the line end after the start of a long string", () => {
    expect(listTexts(`return nil --[[ [unluac error] "a"\n'b ]], "c", [[\nd]] -- it's "e"\n`)).toEqual(['c', 'd']);
});

test("lua engine doesn't list the quotes in a comment without an end", () => {
    expect(listTexts('return "a" --[[ "b"\n"c"\n')).toEqual(['a']);
});

test('lua engine lists the strings before a quote or a bracket without an end', () => {
    expect(listTexts('return "a" --[[ [[b]] "c ]]\n')).toEqual(['a']);
    expect(listTexts('return "a" --[[ [[b]] [[c\n')).toEqual(['a']);
});
