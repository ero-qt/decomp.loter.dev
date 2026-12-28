import { formatTarget, readTokens } from '#contract/document';
import { failed } from '#contract/reply';
import { readRows } from '#contract/rows';
import { hasModifier, modifiersOf } from '#contract/symbols';
import { expect, spyOn, test } from 'bun:test';
import * as unluac from 'unluac-js';
import { zipFile } from '../shared/zip-testing';
import { files, fixture } from './fixture';
import { createLuaHandlers } from './handlers';
import { breakReads, packGame, useLuaEngine } from './testing';

const connect = useLuaEngine();
const compiled = await files.lua51.bytes();
const compiledForLuajit = await files.luajitStripped.bytes();
const broken = await fixture.broken.bytes();
const signal = new AbortController().signal;

async function listGame(entries: Record<string, string | Uint8Array>) {
    const engine = connect();
    const fileId = await engine.open('game.love', packGame(entries));
    const { note, ...rows } = await engine.list(fileId);

    return { engine, fileId, note, rows: readRows(rows) };
}

// returns the names of the resources, folders and scripts in an archive without the functions
async function listNames(entries: Record<string, string | Uint8Array>): Promise<string[]> {
    return (await listGame(entries)).rows.filter(row => row.kind !== 'function').map(row => row.name);
}

// opens the archive and returns the refusal, or `undefined` for an archive that opens
async function readRefusal(file: File): Promise<string | undefined> {
    return (await createLuaHandlers().open(1, file.name, file, signal)).error;
}

test("lua engine lists an archive's folders by path, then its scripts by path with their functions", async () => {
    const { rows, note } = await listGame({
        'main.lua': 'function start() end\n',
        'libs/hump/shapes.luac': compiled,
        'libs/hump/': '',
        'conf.lua': '',
        'libs/class.lua': compiledForLuajit,
    });

    expect(rows.map(({ kind, name, parent }) => [kind, name, parent])).toEqual([
        ['folder', 'libs', -1],
        ['folder', 'libs/hump', -1],
        ['resource', 'conf.lua', -1],
        ['resource', 'class.lua', 0],
        ['function', 'fn', 3],
        ['function', 'fn2', 3],
        ['function', 'tbl.new', 3],
        ['function', 'tbl.area', 3],
        ['function', 'tbl.scale', 3],
        ['function', 'makeCounter', 3],
        ['function', 'describe', 3],
        ['resource', 'shapes.lua', 1],
        ['function', 'multiply', 11],
        ['function', 'sum', 11],
        ['function', 'Shape.new', 11],
        ['function', 'Shape.area', 11],
        ['function', 'Shape.scale', 11],
        ['function', 'makeCounter', 11],
        ['function', 'describe', 11],
        ['resource', 'main.lua', -1],
        ['function', 'start', 19],
    ]);
    // a script's key is the key of the script before plus 1 and that script's size
    const shapesKey = 3 + 1 + compiledForLuajit.length;
    const mainKey = shapesKey + 1 + compiled.length;
    expect(rows.map(row => row.key)).toEqual([
        ...[0, 1, 2],
        ...[0, 1, 2, 3, 4, 5, 6, 7].map(index => 3 + index),
        ...[0, 1, 2, 3, 4, 5, 6, 7].map(index => shapesKey + index),
        ...[mainKey, mainKey + 1],
    ]);
    expect(rows.map(row => modifiersOf(row.flags))).toEqual(rows.map(row => (row.kind === 'resource' ? ['document'] : [])));
    expect(note).toBe('');
});

test("lua engine lists an archive's other files by path with their sizes in a section before the folders and scripts", async () => {
    const { rows, note } = await listGame({
        'main.lua': 'function start() end\n',
        'sounds/': '',
        'sounds/jump.ogg': new Uint8Array(12345),
        'libs/shapes.luac': compiled,
        'images/player.png': 'an image',
        '__MACOSX/images/._player.png': 'attributes',
        'broken.lua': broken,
        'data/levels': '',
    });

    expect(rows.slice(0, 6).map(({ kind, name, detail, parent, flags }) => [kind, name, detail, parent, modifiersOf(flags)])).toEqual([
        ['section', 'Resources', '', -1, []],
        ['resource', 'data/levels', '0 bytes', 0, []],
        ['resource', 'images/player.png', '8 bytes', 0, []],
        ['resource', 'sounds/jump.ogg', '12,345 bytes', 0, []],
        ['folder', 'libs', '', -1, []],
        ['resource', 'shapes.lua', '', 4, ['document']],
    ]);
    expect(rows.at(-2)).toMatchObject({ kind: 'resource', name: 'main.lua', detail: '', parent: -1 });
    expect(rows.slice(0, 6).map(row => row.key)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(rows.at(-2)!.key).toBe(5 + 1 + compiled.length);
    expect(note).toBe("1 script that the engine can't read not shown");
});

test("lua engine keeps an archive's folder with the name Resources apart from the section of the other files", async () => {
    const { rows } = await listGame({ 'Resources/theme.lua': '', 'Resources/theme.png': 'an image' });

    expect(rows.map(({ kind, name, parent }) => [kind, name, parent])).toEqual([
        ['section', 'Resources', -1],
        ['resource', 'Resources/theme.png', 0],
        ['folder', 'Resources', -1],
        ['resource', 'theme.lua', 2],
    ]);
});

test('lua engine leaves out the files that macOS adds to an archive', async () => {
    const attributes = Uint8Array.of(0, 5, 0x16, 7, 0, 2, 0, 0);

    expect(await listNames({ 'src/main.lua': '', '__MACOSX/src/._main.lua': attributes })).toEqual(['src', 'main.lua']);
});

test("lua engine shows an archive's script under the entry's file name instead of the source's name from the debug information", async () => {
    expect(await listNames({ 'main.luac': compiled, 'other.lua': compiled })).toEqual(['main.lua', 'other.lua']);
});

test("lua engine finds an archive's scripts by the extensions .lua and .luac in any case and lists any other file as a resource", async () => {
    expect(await listNames({ 'MAIN.LUA': '', 'shapes.LuaC': compiled, 'main.lua.bak': '', 'lua': '' })).toEqual([
        'Resources',
        'lua',
        'main.lua.bak',
        'MAIN.LUA',
        'shapes.lua',
    ]);
});

test("lua engine writes the documents of an archive's plain and compiled scripts with each script's own declarations", async () => {
    const { engine, fileId, rows } = await listGame({
        'a.lua': 'local t = {} function t:area() end\n',
        'b.lua': compiled,
        'c.lua': compiledForLuajit,
    });

    for (const [index, { key, kind }] of rows.entries()) {
        if (kind === 'resource') {
            const end = rows.findIndex((row, other) => other > index && row.kind === 'resource');
            const declared = rows.slice(index, end < 0 ? undefined : end).map(row => formatTarget({ fileId, key: row.key }));
            const document = await engine.read(fileId, key, 'lua');
            const tokens = readTokens(document).filter(({ kind, flags }) => {
                return ['resource', 'function'].includes(kind) && hasModifier(flags, 'declaration');
            });

            expect(tokens.map(token => token.target)).toEqual(declared);
            // the last part of the function's name, like `area` for `Shape.area`
            expect(tokens.slice(1).map(({ start, length }) => document.text.slice(start, start + length))).toEqual(
                rows.slice(index + 1, index + declared.length).map(row => row.name.split('.').at(-1)!),
            );
        }
    }
});

for (const { title, source, text } of [
    { title: 'as it is', source: '-- a comment\nx  =  1\n', text: '-- a comment\nx  =  1\n' },
    { title: 'with a line end in place of each carriage return', source: 'a = 1\r\nb = 2\rc = 3\r\n', text: 'a = 1\nb = 2\nc = 3\n' },
    { title: 'with a line end after the last line', source: 'a = 1', text: 'a = 1\n' },
    { title: 'without a byte order mark', source: '\ufeffa = 1\n', text: 'a = 1\n' },
    { title: 'with a mark for a broken byte', source: Uint8Array.from([0x61, 0xff, 0x62, 0x0a]), text: 'a\ufffdb\n' },
    { title: 'without a text when the script is empty', source: '', text: '' },
]) {
    test(`lua engine shows plain source ${title}`, async () => {
        const { engine, fileId } = await listGame({ 'main.lua': source });
        const document = await engine.read(fileId, 0, 'lua');

        expect(document.text).toBe(text);
        expect(readTokens(document)).toHaveLength(1);
    });
}

test("lua engine counts an archive's scripts that it can't read in the note and lists the others", async () => {
    const first = await listGame({ 'main.lua': 'return 1', 'broken.lua': broken });
    const second = await listGame({ 'main.lua': compiled, 'broken.lua': broken, 'libs/broken.luac': broken });

    expect(first.note).toBe("1 script that the engine can't read not shown");
    expect(first.rows.map(row => row.name)).toEqual(['main.lua']);
    expect(second.note).toBe("2 scripts that the engine can't read not shown");
    expect(second.rows[0].name).toBe('main.lua');
});

test("lua engine writes the scripts that it can't read before the functions with an error in the note", async () => {
    const damaged = await (await breakReads('function first(list, key) return list[key] end')).bytes();
    const { note } = await listGame({ 'a.lua': damaged, 'b.lua': damaged, 'broken.lua': broken });

    expect(note).toBe("1 script that the engine can't read not shown; 2 functions aren't complete");
});

test("lua engine leaves out an archive's scripts over 16 MB in all and counts them in the note", async () => {
    const half = `--${' '.repeat(8 * 1024 * 1024 - 3)}\n`;
    const { note, rows } = await listGame({ 'a.lua': half, 'b.lua': half, 'c.lua': 'return 1', 'd.lua': compiled, 'e.lua': '' });

    expect(rows.map(row => row.name)).toEqual(['a.lua', 'b.lua', 'e.lua']);
    expect(note).toBe('2 scripts over the limit of 16 MB for all scripts not shown');
});

test('lua engine counts a single script over 16 MB as over the limit and refuses an archive with only that script', async () => {
    const large = new Uint8Array(16 * 1024 * 1024 + 1);
    const { note, rows } = await listGame({ 'large.lua': large, 'main.lua': 'return 1' });

    expect(rows.map(row => row.name)).toEqual(['main.lua']);
    expect(note).toBe('1 script over the limit of 16 MB for all scripts not shown');
    expect(await readRefusal(packGame({ 'large.lua': large }))).toBe("The engine can't read game.love: large.lua has more than 16 MB.");
});

test("lua engine doesn't count a script that it can't read toward the limit of 16 MB", async () => {
    const megabyte = 1024 * 1024;
    const { note, rows } = await listGame({
        'broken.lua': Buffer.concat([broken, Buffer.alloc(10 * megabyte, 0xff)]),
        'main.lua': `--${' '.repeat(8 * megabyte)}\n`,
    });

    expect(rows.map(row => row.name)).toEqual(['main.lua']);
    expect(note).toBe("1 script that the engine can't read not shown");
});

test("lua engine counts an archive's encrypted scripts, scripts with another compression and damaged scripts as unreadable", async () => {
    const bytes = Buffer.from('return 1');
    const zip = zipFile([
        { name: 'encrypted.lua', bytes, flags: 1 },
        { name: 'lzma.lua', bytes, method: 14 },
        { name: 'main.lua', bytes },
        { name: 'short.lua', bytes, size: 1 },
    ]);
    const engine = connect();
    const { note, ...rows } = await engine.list(await engine.open('game.love', new File([zip], 'game.love')));

    expect(readRows(rows).map(row => row.name)).toEqual(['main.lua']);
    expect(note).toBe("3 scripts that the engine can't read not shown");
});

test('lua engine opens the document of each script when scripts have the same name in the tree', async () => {
    const { engine, fileId, rows } = await listGame({
        'a.lua': '-- 1\n',
        'a.luac': compiled,
        'A.lua': '-- 2\n',
        '/a.lua': '-- 3\n',
        'a/a.lua': '-- 4\n',
    });
    const scripts = rows.filter(row => row.kind === 'resource');
    const firstLines = await Promise.all(scripts.map(async ({ key }) => (await engine.read(fileId, key, 'lua')).text.split('\n')[0]));

    expect(scripts.map(({ name, parent }, index) => [name, parent, firstLines[index]])).toEqual([
        ['a.lua', -1, '-- 3'],
        ['A.lua', -1, '-- 2'],
        ['a.lua', -1, '-- 1'],
        ['a.lua', -1, 'local Shape = {}'],
        ['a.lua', 0, '-- 4'],
    ]);
});

test('lua engine opens 2 archives and a bytecode file at once with their own scripts', async () => {
    const engine = connect();
    const opened = [packGame({ 'a.lua': '-- a\n', 'b.lua': compiled }), files.lua54, packGame({ 'c.lua': compiled, 'd.lua': '-- d\n' })];
    const fileIds = await Promise.all(opened.map(file => engine.open(file.name, file)));
    const names = await Promise.all(
        fileIds.map(async fileId => readRows(await engine.list(fileId)).filter(row => row.kind === 'resource').map(row => row.name)),
    );

    expect(names).toEqual([['a.lua', 'b.lua'], ['shapes.lua'], ['c.lua', 'd.lua']]);
});

test('lua engine refuses an archive without a script, with only broken scripts or with a damaged zip file', async () => {
    const zip = await packGame({ 'main.lua': 'return 1' }).bytes();

    expect(await readRefusal(packGame({ 'readme.md': 'A text file.' }))).toBe("game.love doesn't have a Lua script.");
    expect(await readRefusal(packGame({ 'main.lua': broken }))).toStartWith("The engine can't read game.love: unexpected end of input at offset ");
    expect(await readRefusal(new File([zip.slice(0, 40)], 'game.love'))).toBe("game.love: The file isn't a zip file.");
});

test('lua engine only loads the decompiler for an archive with a compiled script', async () => {
    const init = spyOn(unluac, 'init').mockRejectedValue(new Error('503 Service Unavailable'));

    try {
        expect(await readRefusal(packGame({ 'main.lua': 'return 1' }))).toBeUndefined();
        expect(init).not.toHaveBeenCalled();
        expect(await readRefusal(packGame({ 'main.lua': compiled }))).toBe(
            "The Lua engine couldn't load its decompiler: 503 Service Unavailable",
        );
    } finally {
        init.mockRestore();
    }
});

test('lua engine stops opening an archive once its signal aborts', async () => {
    const handlers = createLuaHandlers();
    const game = packGame({ 'a.lua': compiled, 'b.lua': compiled });
    const controller = new AbortController();
    const decompile = spyOn(unluac, 'decompileRich').mockImplementation(async () => {
        controller.abort();
        throw new unluac.UnluacError('test', 'not decompiled');
    });

    try {
        await expect(handlers.open(1, game.name, game, AbortSignal.abort())).rejects.toThrow('aborted');
        expect(decompile).not.toHaveBeenCalled();
        await expect(handlers.open(1, game.name, game, controller.signal)).rejects.toThrow('aborted');
        expect(decompile).toHaveBeenCalledTimes(1);
        expect(await handlers.list(1, signal)).toEqual(failed("The Lua engine doesn't have an open file with the id 1."));
    } finally {
        decompile.mockRestore();
    }
});

test('lua engine stops opening an archive for an abort that arrives while the engine decompiles a script', async () => {
    const controller = new AbortController();
    const scripts = ['a.lua', 'b.lua', 'c.lua'].map(name => ({ name, bytes: compiled, stored: true }));
    const decompile = spyOn(unluac, 'decompileRich').mockImplementation(async () => {
        // arrives in the next turn of the message loop, like the message that stops the engine from opening a file
        setTimeout(() => controller.abort());
        throw new unluac.UnluacError('test', 'not decompiled');
    });
    // makes each script take a second
    let time = 0;
    const now = spyOn(performance, 'now').mockImplementation(() => (time += 1000));

    try {
        const opened = createLuaHandlers().open(1, 'game.love', new File([zipFile(scripts)], 'game.love'), controller.signal);

        await expect(opened).rejects.toThrow('aborted');
        expect(decompile).toHaveBeenCalledTimes(1);
    } finally {
        now.mockRestore();
        decompile.mockRestore();
    }
});
