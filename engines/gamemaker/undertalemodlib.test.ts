import { beforeEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readReply } from '../dotnet/replies';
import { frameworkFolder, publishEngine } from './build';
import { fixtureFolder, games } from './fixture';
import { buildFixture } from './fixture/build';
import { loadRuntime } from './runtime';

interface Listing {
    displayName: string | null;
    version: string;
    bytecodeVersion: number;
    isNative: boolean;
    entries: { index: number; name: string | null; parent: number | null; canDecompile: boolean }[];
    warnings: string[];
}

await publishEngine();

const { exports: engine } = await loadRuntime(pathToFileURL(`${frameworkFolder}/dotnet.js`).href);

beforeEach(() => engine.Reset());

async function open(fileId: number, file: File) {
    return readReply<boolean>(engine.Open(fileId, file.name, await file.bytes()));
}

function list(fileId: number): Listing {
    return readReply<Listing>(engine.List(fileId)).value!;
}

async function decompileAll(file: File): Promise<Record<string, string>> {
    await open(1, file);
    const entries = list(1).entries.filter(({ canDecompile }) => canDecompile);

    return Object.fromEntries(entries.map(({ index, name }) => [name, readReply<string>(engine.Read(1, index)).value!]));
}

// finds the code entry that the list in the CODE chunk points to with the pointer at the index
function findCodeEntry(bytes: Uint8Array, index: number): { view: DataView; pointer: number; entry: number } {
    const view = new DataView(bytes.buffer);
    const pointer = Buffer.from(bytes).indexOf('CODE') + 12 + index * 4;

    return { view, pointer, entry: view.getUint32(pointer, true) };
}

// reads the fixture's GML files of the folders by the names of their code entries
async function readSources(...folders: string[]): Promise<Record<string, string>> {
    const paths = folders.flatMap(folder => {
        const path = join(import.meta.dir, 'fixture', 'src', folder);
        return readdirSync(path).map(name => join(path, name));
    });

    return Object.fromEntries(await Promise.all(paths.map(async path => [basename(path, '.gml'), await Bun.file(path).text()])));
}

test('a GameMaker: Studio 1.4 game opens with its version and its code entries', async () => {
    expect(await open(1, games.studio1)).toEqual({ value: true });

    expect(list(1)).toEqual({
        displayName: 'Studio 1 fixture',
        version: '1.0.0.9999',
        bytecodeVersion: 16,
        isNative: false,
        entries: [
            { index: 0, name: 'gml_Object_obj_player_Create_0', parent: null, canDecompile: true },
            { index: 1, name: 'gml_Object_obj_player_Step_0', parent: null, canDecompile: true },
            { index: 2, name: 'gml_Room_room0_Create', parent: null, canDecompile: true },
            { index: 3, name: 'gml_Script_scr_announce', parent: null, canDecompile: true },
            { index: 4, name: 'gml_Script_scr_damage', parent: null, canDecompile: true },
        ],
        warnings: [],
    });
});

test("List returns each function of a GameMaker Studio 2.3 script with the script's code entry as its parent", async () => {
    expect(await open(1, games.studio2)).toEqual({ value: true });

    const { entries, ...info } = list(1);
    const functions = entries.filter(({ parent }) => parent !== null);

    expect(info).toEqual({ displayName: 'Studio 2 fixture', version: '2.3.0.0', bytecodeVersion: 17, isNative: false, warnings: [] });
    expect(entries.map(({ index }) => index)).toEqual([...entries.keys()]);
    expect(entries.every(({ parent, canDecompile }) => canDecompile === (parent === null))).toBe(true);
    expect(functions.map(({ name, parent }) => [name, entries[parent!].name])).toEqual([
        ['gml_Script_scr_announce', 'gml_GlobalScript_scr_announce'],
        ['gml_Script_scr_damage', 'gml_GlobalScript_scr_damage'],
    ]);
});

test.each(['studio1', 'studio2'] as const)('every code entry of the %s game decompiles to its source', async studio => {
    const code = await decompileAll(games[studio]);

    expect(code).toEqual(await readSources('shared', studio));
});

test('decompiled code has the names, calls, strings and constants of the source', async () => {
    const code = await decompileAll(games.studio2);

    expect(code.gml_GlobalScript_scr_damage).toContain('scr_announce("héllo ✓", total);');
    expect(code.gml_GlobalScript_scr_damage).toContain('for (var i = 0; i < 10; i++)');
    expect(code.gml_GlobalScript_scr_damage).toContain('instance_create_depth(arg0.x + i, arg0.y, 0, obj_player);');
    expect(code.gml_Object_obj_player_Step_0).toContain('if (keyboard_check(vk_left))');
});

test('Read returns an error for a function that a script declares, whose text is in the script', async () => {
    await open(1, games.studio2);
    const { index } = list(1).entries.find(({ parent }) => parent !== null)!;

    expect(readReply(engine.Read(1, index)).error).toBe('gml_Script_scr_announce is part of the code entry gml_GlobalScript_scr_announce.');
});

test('Read returns an error for an index without a code entry', async () => {
    await open(1, games.studio1);

    expect(readReply(engine.Read(1, 5)).error).toBe("studio1.win doesn't have a code entry with the index 5.");
    expect(readReply(engine.Read(1, -1)).error).toBe("studio1.win doesn't have a code entry with the index -1.");
});

test("Read returns an error for bytecode that doesn't decompile and still reads the next code entry", async () => {
    const bytes = await games.studio1.bytes();
    const { view, entry } = findCodeEntry(bytes, 0);

    // replaces the opcode of the first instruction, which the entry points to from its fourth field
    bytes[entry + 12 + view.getInt32(entry + 12, true) + 3] = 0xff;
    await open(1, new File([bytes], 'opcode.win'));

    expect(readReply(engine.Read(1, 0)).error).toBe("The engine can't write the GML of gml_Object_obj_player_Create_0.");
    expect(readReply<string>(engine.Read(1, 1)).value).toContain('if (keyboard_check(vk_left))');
});

test('Read returns an error for a code entry without a name', async () => {
    const bytes = await games.studio1.bytes();
    const { view, entry } = findCodeEntry(bytes, 1);
    view.setUint32(entry, 0, true);
    await open(1, new File([bytes], 'nameless.win'));

    expect(list(1).entries[1]).toEqual({ index: 1, name: null, parent: null, canDecompile: true });
    expect(readReply(engine.Read(1, 1)).error).toBe("The engine can't write the GML of a code entry without a name.");
});

test('Open returns an error for a game with the same code entry twice', async () => {
    const bytes = await games.studio2.bytes();
    const { view, pointer } = findCodeEntry(bytes, 3);
    view.setUint32(pointer, findCodeEntry(bytes, 0).entry, true);

    expect(await open(1, new File([bytes], 'twice.win'))).toEqual({ error: "twice.win isn't a readable GameMaker game." });
});

test('a game that was compiled to native code opens without code entries', async () => {
    expect(await open(1, games.native)).toEqual({ value: true });

    expect(list(1)).toEqual({
        displayName: 'Native fixture',
        version: '2.3.0.0',
        bytecodeVersion: 17,
        isNative: true,
        entries: [],
        warnings: [],
    });
});

test('a file that is cut off or not a game returns an error and the next game opens', async () => {
    const unreadable = {
        'text.win': new File(['not a game'], 'text.win'),
        'empty.win': new File([], 'empty.win'),
        'half.win': new File([games.studio2.slice(0, games.studio2.size / 2)], 'half.win'),
        'cut.win': new File([games.studio1.slice(0, -1)], 'cut.win'),
    };

    for (const [name, file] of Object.entries(unreadable)) {
        expect(await open(1, file)).toEqual({ error: `${name} isn't a readable GameMaker game.` });
        expect(await open(1, games.studio1)).toEqual({ value: true });
        engine.Close(1);
    }
});

test("Open returns an error that names the memory for a game that doesn't fit in it", async () => {
    const bytes = await games.studio1.bytes();
    // changes the number of code entries to 2147483647 because a list that long takes 8 GB
    new DataView(bytes.buffer).setUint32(Buffer.from(bytes).indexOf('CODE') + 8, 0x7fffffff, true);

    expect(await open(1, new File([bytes], 'huge.win'))).toEqual({ error: "huge.win doesn't fit in the engine's memory." });
    expect(await open(1, games.studio1)).toEqual({ value: true });
});

test('a game with an unsupported bytecode version returns an error with the version', async () => {
    const bytes = await games.studio1.bytes();
    // changes the bytecode version, which comes after the headers of FORM and GEN8 and a 1-byte flag
    bytes[17] = 18;

    expect(await open(1, new File([bytes], 'newer.win'))).toEqual({ error: "newer.win has the bytecode version 18, which the engine can't read." });
});

test('a warning that UndertaleModLib reports while it opens a game is in the listing', async () => {
    const bytes = await games.studio2.bytes();
    const padded = new Uint8Array(bytes.length + 4);
    padded.set(bytes);

    // adds 4 zeros to the lengths of the last chunk and of FORM, which the last chunk doesn't use
    const view = new DataView(padded.buffer);
    const audio = Buffer.from(bytes).lastIndexOf('AUDO');
    view.setUint32(4, view.getUint32(4, true) + 4, true);
    view.setUint32(audio + 4, view.getUint32(audio + 4, true) + 4, true);

    expect(await open(1, new File([padded], 'padded.win'))).toEqual({ value: true });
    expect(list(1).warnings).toEqual([expect.stringContaining('4 padding?')]);
});

test('Close drops the game and keeps the other games', async () => {
    await open(1, games.studio1);
    await open(2, games.studio2);

    expect(readReply(engine.Close(1))).toEqual({ value: true });

    expect(readReply(engine.List(1)).error).toBe("The GameMaker engine doesn't have an open file with the id 1.");
    expect(readReply(engine.Read(1, 0)).error).toBe("The GameMaker engine doesn't have an open file with the id 1.");
    expect(readReply(engine.Close(1)).error).toBe("The GameMaker engine doesn't have an open file with the id 1.");
    expect(list(2).displayName).toBe('Studio 2 fixture');
    expect(await open(1, games.studio1)).toEqual({ value: true });
});

test('2 open games decompile to their own sources in any order', async () => {
    await open(1, games.studio1);
    await open(2, games.studio2);

    const read = (fileId: number, name: string) => {
        const { index } = list(fileId).entries.find(entry => entry.name === name)!;

        return readReply<string>(engine.Read(fileId, index)).value;
    };
    const [studio1, studio2] = await Promise.all([readSources('studio1'), readSources('studio2')]);

    expect(read(2, 'gml_GlobalScript_scr_damage')).toBe(studio2.gml_GlobalScript_scr_damage);
    expect(read(1, 'gml_Script_scr_damage')).toBe(studio1.gml_Script_scr_damage);
    expect(read(2, 'gml_GlobalScript_scr_announce')).toBe(studio2.gml_GlobalScript_scr_announce);
});

test('Reset drops every game', async () => {
    await open(1, games.studio1);
    await open(2, games.studio2);

    engine.Reset();

    expect(readReply(engine.List(1)).error).toBe("The GameMaker engine doesn't have an open file with the id 1.");
    expect(readReply(engine.List(2)).error).toBe("The GameMaker engine doesn't have an open file with the id 2.");
});

test('Open returns an error for an id that an open game has', async () => {
    await open(1, games.studio1);

    expect(await open(1, games.studio2)).toEqual({ error: 'The GameMaker engine already has an open file with the id 1.' });
    expect(list(1).displayName).toBe('Studio 1 fixture');
});

test("publish doesn't write compressed copies or build files beside the sources", () => {
    const buildFolders = ['src/bin', 'src/obj', 'fixture/builder/bin', 'fixture/builder/obj'];
    // lists the ignored files too because the submodules ignore their own bin and obj
    const vendorFiles = ['vendor/UndertaleModTool', 'vendor/UndertaleModTool/Underanalyzer'].flatMap(folder => {
        const { stdout } = Bun.spawnSync(['git', 'status', '--porcelain', '--ignored'], { cwd: join(import.meta.dir, folder) });
        return stdout.toString().split('\n').filter(line => line !== '');
    });

    expect(readdirSync(frameworkFolder).filter(name => /\.(br|gz)$/.test(name))).toEqual([]);
    expect(buildFolders.filter(folder => existsSync(join(import.meta.dir, folder)))).toEqual([]);
    // UndertaleModLib's project writes gitversion.txt itself
    expect(vendorFiles.filter(line => line !== '!! UndertaleModLib/gitversion.txt')).toEqual([]);
});

test('buildFixture writes the same bytes on every build', async () => {
    const again = fileURLToPath(new URL('../../artifacts/gamemaker-fixture-again/', import.meta.url));
    rmSync(again, { recursive: true, force: true });

    await buildFixture(again);

    for (const name of ['studio1.win', 'studio2.win', 'native.win']) {
        expect(await Bun.file(join(again, name)).bytes()).toEqual(await Bun.file(join(fixtureFolder, name)).bytes());
    }
    rmSync(again, { recursive: true, force: true });
}, 120000);
