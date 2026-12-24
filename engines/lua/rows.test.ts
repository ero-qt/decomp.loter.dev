import { readRows, type Row } from '#contract/rows';
import { expect, test } from 'bun:test';
import { files } from './fixture';
import { findCompileCommand } from './fixture/build';
import { useLuaEngine } from './testing';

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

function compileSource(name: string, source: string): File {
    const { stdout } = Bun.spawnSync(findCompileCommand(name, '-', '-'), { stdin: Buffer.from(source) });

    return new File([Uint8Array.from(stdout)], 'compiled.luac');
}

async function listFile(file: File): Promise<Row[]> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const listing = await engine.list(fileId);
    await engine.close(fileId);

    return readRows(listing);
}

// joins the names from the script down to each row, like `shapes.lua > makeCounter`
function listPaths(rows: Row[]): string[] {
    const paths: string[] = [];
    for (const { name, parent } of rows) {
        paths.push(parent < 0 ? name : `${paths[parent]} > ${name}`);
    }

    return paths;
}

// writes another source name of the same length into a file's debug information
async function replaceSourceName(file: File, name: string): Promise<File> {
    const text = Buffer.from(await file.bytes()).toString('latin1');

    return new File([Buffer.from(text.replaceAll('@shapes.lua', name), 'latin1')], 'compiled.luac');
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
