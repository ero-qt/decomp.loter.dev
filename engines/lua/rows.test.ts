import { readRows, type Row } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import type { Script } from './files';
import { files } from './fixture';
import { listRows } from './rows';
import { compileSource, replaceSourceName, useLuaEngine } from './testing';

const connect = useLuaEngine();

const nestedSource = `
function outer()
    function inner() end
    register(function()
        function handler() end
    end)
end
register(function()
    function listener() end
end)
`;

const unusualSource = `
if ready then
    function twice() end
else
    function twice() end
end
register(function() function first() end end)(function() function second() end end)
do return end
function unreachable()
    function inner() end
end
`;

async function listFile(file: File): Promise<Row[]> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const listing = await engine.list(fileId);
    await engine.close(fileId);

    return readRows(listing);
}

// creates a script of 40 bytes with 1 function for each name
function createScript(name: string, functionNames: string[]): Script {
    const declaration = { start: 0, nameStart: 0, nameLength: 0, parametersEnd: 0, end: 0 };

    return {
        name,
        folder: 'libs',
        path: `libs/${name}`,
        size: 40,
        text: '',
        dialect: null,
        sourcePath: '',
        functions: functionNames.map(functionName => ({ ...declaration, name: functionName, parent: -1, sourceStart: 0, sourceEnd: 0 })),
        incompleteCount: 0,
        missingReason: null,
        isWaiting: false,
        bytecode: null,
    };
}

// joins the names from the script down to each row, like `shapes.lua > makeCounter`
function listPaths(rows: Row[]): string[] {
    const paths: string[] = [];
    for (const { name, parent } of rows) {
        paths.push(parent < 0 ? name : `${paths[parent]} > ${name}`);
    }

    return paths;
}

for (const file of [files.lua51, files.lua54, files.luajit]) {
    test(`lua engine lists the script of ${file.name} and its named functions in the order of the text`, async () => {
        const rows = await listFile(file);

        expect(rows.map(({ kind, name, parent }) => [kind, name, parent])).toEqual([
            ['resource', 'shapes.lua', -1],
            ['function', 'multiply', 0],
            ['function', 'sum', 0],
            ['function', 'Shape.new', 0],
            ['function', 'Shape.area', 0],
            ['function', 'Shape.scale', 0],
            ['function', 'makeCounter', 0],
            ['function', 'describe', 0],
        ]);
        expect(rows.map(row => row.key)).toEqual([...rows.keys()]);
        expect(rows.map(row => modifiersOf(row.flags))).toEqual(rows.map((_, index) => (index === 0 ? ['document'] : [])));
    });
}

for (const [file, script] of [[files.lua51Stripped, 'shapes-stripped.lua'], [files.luajitStripped, 'shapes-jit-stripped.lua']] as const) {
    test(`lua engine names the script of ${file.name} after the file and its functions like the decompiled text`, async () => {
        const rows = await listFile(file);

        expect(rows.map(row => row.name)).toEqual([script, 'fn', 'fn2', 'tbl.new', 'tbl.area', 'tbl.scale', 'makeCounter', 'describe']);
    });
}

for (const name of ['shapes.luac', 'shapes-jit.luac']) {
    test(`lua engine lists a function below the nearest function with a name around it in bytecode like ${name}`, async () => {
        expect(listPaths(await listFile(compileSource(name, nestedSource)))).toEqual([
            'compiled.lua',
            'compiled.lua > outer',
            'compiled.lua > outer > inner',
            'compiled.lua > outer > handler',
            'compiled.lua > listener',
        ]);
    });

    test(`lua engine lists 2 functions with the same name and leaves out functions that never run in bytecode like ${name}`, async () => {
        const rows = await listFile(compileSource(name, unusualSource));

        expect(rows.map(({ key, name, parent }) => [key, name, parent])).toEqual([
            [0, 'compiled.lua', -1],
            [1, 'twice', 0],
            [2, 'twice', 0],
            [3, 'first', 0],
            [4, 'second', 0],
        ]);
    });

    test(`lua engine lists functions inside each other 190 deep in bytecode like ${name}`, async () => {
        const starts = Array.from({ length: 190 }, (_, depth) => `function level${depth}()\n`);
        const rows = await listFile(compileSource(name, starts.join('') + 'end\n'.repeat(starts.length)));

        expect(rows.slice(1).map(({ name, parent }) => [name, parent])).toEqual(starts.map((_, depth) => [`level${depth}`, depth]));
    });
}

test('lua engine names the script after the source file without its folders', async () => {
    const [unix] = await listFile(await replaceSourceName(files.lua51, '@src/ab.lua'));
    const [windows] = await listFile(await replaceSourceName(files.lua51, '@C:\\abc.lua'));

    expect([unix.name, windows.name]).toEqual(['ab.lua', 'abc.lua']);
});

test("lua engine names the script after the bytecode's file when the source isn't a file", async () => {
    const [script] = await listFile(await replaceSourceName(files.lua51, '=src/ab.lua'));

    expect(script.name).toBe('compiled.lua');
});

test("lua engine names the script after the bytecode's file when the source's path ends in a folder", async () => {
    const [script] = await listFile(await replaceSourceName(files.lua51, '@src/files/'));

    expect(script.name).toBe('compiled.lua');
});

test("lua engine keeps letters outside ASCII in the script's name", async () => {
    const [script] = await listFile(await replaceSourceName(files.lua51, Buffer.from('@shäpe.lua').toString('latin1')));

    expect(script.name).toBe('shäpe.lua');
});

test('lua engine only replaces the extension .luac in the name of a stripped file', async () => {
    const names = ['SHAPES.LUAC', 'shapes.luac.bak', 'shapes'];
    const scripts = await Promise.all(names.map(async name => (await listFile(new File([files.lua51Stripped], name)))[0].name));

    expect(scripts).toEqual(['SHAPES.lua', 'shapes.luac.bak', 'shapes']);
});

test("listRows keeps the keys of a script's functions when an earlier script gets functions", () => {
    const player = createScript('player.lua', ['jump', 'run']);
    const listKeys = (functionNames: string[]) => {
        const { rows } = listRows([createScript('main.lua', functionNames), player], [{ name: 'icon.png', size: 5 }]);

        return rows.map(({ name, key }) => [name, key]);
    };

    const before = [['Resources', 0], ['icon.png', 1], ['libs', 2], ['main.lua', 3]];
    const after = [['player.lua', 44], ['jump', 45], ['run', 46]];
    expect(listKeys([])).toEqual([...before, ...after]);
    expect(listKeys(['load', 'draw'])).toEqual([...before, ['load', 4], ['draw', 5], ...after]);
});
