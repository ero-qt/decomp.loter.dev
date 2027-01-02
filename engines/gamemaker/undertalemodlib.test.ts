import { beforeEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readReply } from '../shared/dotnet/replies';
import { frameworkFolder } from './build';
import { fixtureFolder, games } from './fixture';
import { buildFixture, gameNames } from './fixture/build';
import { readFunctions } from './functions';
import type { CodeUser } from './references';
import type { CodeStrings } from './strings';
import { breakFirstCode, decompileAll, findItem, loadTestRuntime, readListing } from './testing';

const { exports: engine } = await loadTestRuntime();

beforeEach(() => engine.Reset());

async function open(fileId: number, file: File) {
    return readReply<boolean>(engine.Open(fileId, file.name, await file.bytes()));
}

const list = (fileId: number) => readListing(engine, fileId);

// reads the fixture's GML files of the folders by the names of their code entries and turns each 4 spaces of
// indentation into a tab because the engine's GML has tabs
async function readSources(...folders: string[]): Promise<Record<string, string>> {
    const paths = folders.flatMap(folder => {
        const path = join(import.meta.dir, 'fixture', 'src', folder);
        return readdirSync(path).map(name => join(path, name));
    });

    return Object.fromEntries(await Promise.all(paths.map(async path => {
        const source = await Bun.file(path).text();

        return [basename(path, '.gml'), source.replace(/^(?: {4})+/gm, spaces => '\t'.repeat(spaces.length / 4))];
    })));
}

test('a GameMaker: Studio 1.4 game opens with its version, its code entries and the parts that run them', async () => {
    expect(await open(1, games.studio1)).toEqual({ value: true });

    const { entries, objects, rooms, scripts, timelines, resources, ...info } = list(1);
    const findIndex = (name: string) => entries.findIndex(entry => entry.name === name);

    expect(info).toMatchObject({ displayName: 'Studio 1 fixture', version: '1.0.0.9999', bytecodeVersion: 16, isNative: false, globalScripts: [] });
    expect(entries).toEqual([
        { name: 'gml_Object_obj_player_Create_0', parent: null, canDecompile: true },
        { name: 'gml_Object_obj_player_Step_0', parent: null, canDecompile: true },
        { name: 'gml_RoomCC_room0_0_Create', parent: null, canDecompile: true },
        { name: 'gml_Room_room0_Create', parent: null, canDecompile: true },
        { name: 'gml_Timeline_tl_intro_30', parent: null, canDecompile: true },
        { name: 'gml_Object_obj_player_Alarm_0', parent: null, canDecompile: true },
        { name: 'gml_Script_scr_announce', parent: null, canDecompile: true },
        { name: 'gml_Script_scr_damage', parent: null, canDecompile: true },
    ]);
    expect(objects).toEqual([{ name: 'obj_player', events: [{ type: 0, subtype: 0, code: 0 }, { type: 2, subtype: 0, code: 5 }, { type: 3, subtype: 0, code: 1 }] }]);
    expect(rooms).toEqual([
        { name: 'room0', creationCode: 3, instances: [{ id: 100000, object: 'obj_player', creationCode: 2, preCreateCode: null }] },
    ]);
    expect(scripts.map(({ name, code }) => [name, code])).toEqual([
        ['scr_announce', findIndex('gml_Script_scr_announce')],
        ['scr_damage', findIndex('gml_Script_scr_damage')],
    ]);
    expect(timelines).toEqual([{ name: 'tl_intro', moments: [{ step: 30, code: 4 }] }]);
});

// the resources that the fixture's builder adds with `AddResources`
const addedResources = {
    sprites: [{ name: 'spr_enemy', width: 32, height: 48, frames: 2 }],
    backgrounds: ['bg_ground'],
    sounds: [],
    fonts: [{ name: 'fnt_menu', fontName: 'Arial', size: 12 }],
    paths: ['pth_patrol'],
    shaders: ['shd_flash'],
    sequences: [],
    animationCurves: [],
    particleSystems: [],
    extensions: ['ext_gamepad'],
};

test('List returns the resources of old, new and native games', async () => {
    await open(1, games.studio1);
    await open(2, games.studio2);
    await open(3, games.studio2023);
    await open(4, games.native);

    expect(list(1).resources).toEqual(addedResources);
    expect(list(2).resources).toEqual({
        ...addedResources,
        sprites: [...addedResources.sprites, { name: 'spr_player', width: 1, height: 1, frames: 1 }],
        sounds: [{ name: 'snd_hit', type: '.wav', file: 'snd_hit.wav' }],
    });
    expect(list(3).resources).toMatchObject({
        // the Spine sprite has 1 image, which is the atlas and not a frame
        sprites: [{ name: 'spr_dragon', width: 64, height: 64, frames: null }, { name: 'spr_player', width: 1, height: 1, frames: 1 }],
        sequences: ['seq_intro'],
        animationCurves: ['ac_jump'],
        particleSystems: ['ps_smoke'],
    });
    expect(list(4).resources).toEqual(addedResources);
});

test("a game with a resource without a name and a font size that isn't a number opens", async () => {
    const bytes = await games.studio1.bytes();
    const sprite = findItem(bytes, 'SPRT', 0);
    const font = findItem(bytes, 'FONT', 0);
    // clears the name of the sprite and changes the font's size, which comes after 2 names
    sprite.view.setUint32(sprite.item, 0, true);
    font.view.setUint32(font.item + 8, 0xffffffff, true);

    expect(await open(1, new File([bytes], 'broken.win'))).toEqual({ value: true });
    expect(list(1).resources).toEqual({
        ...addedResources,
        sprites: [{ name: null, width: 32, height: 48, frames: 2 }],
        fonts: [{ name: 'fnt_menu', fontName: 'Arial', size: null }],
    });
});

test('a font size with a fraction keeps it and an infinite font size is left out', async () => {
    const bytes = await games.studio2.bytes();
    const { view, item } = findItem(bytes, 'FONT', 0);

    // writes the size as a negative float, like GameMaker since 2.3
    for (const [fileId, [written, size]] of [[-7.5, 7.5], [-Infinity, null]].entries()) {
        view.setFloat32(item + 8, written!, true);

        expect(await open(fileId, new File([bytes], 'size.win'))).toEqual({ value: true });
        expect(list(fileId).resources.fonts).toEqual([{ name: 'fnt_menu', fontName: 'Arial', size }]);
    }
});

test('a game with an empty place in its lists of resources and without the chunk of the paths opens', async () => {
    const bytes = await games.studio1.bytes();
    for (const chunkName of ['SPRT', 'BGND', 'FONT', 'SHDR', 'EXTN']) {
        const { view, pointer } = findItem(bytes, chunkName, 0);
        view.setUint32(pointer, 0, true);
    }

    // makes the chunk before the paths as long as both chunks, because the library skips the end of a chunk
    const view = new DataView(bytes.buffer);
    const [backgrounds, paths] = ['BGND', 'PATH'].map(chunkName => Buffer.from(bytes).indexOf(chunkName));
    view.setUint32(backgrounds + 4, paths + view.getUint32(paths + 4, true) - backgrounds, true);

    expect(await open(1, new File([bytes], 'holes.win'))).toEqual({ value: true });
    expect(list(1).resources).toEqual({ ...addedResources, sprites: [], backgrounds: [], fonts: [], paths: [], shaders: [], extensions: [] });
});

test("List returns each function of a GameMaker Studio 2.3 game with the declaring script's or event's code entry as its parent", async () => {
    expect(await open(1, games.studio2)).toEqual({ value: true });

    const { entries, globalScripts, rooms, ...info } = list(1);
    const functions = entries.filter(({ parent }) => parent !== null);

    expect(info).toMatchObject({ displayName: 'Studio 2 fixture', version: '2.3.0.0', bytecodeVersion: 17, isNative: false });
    expect(entries.every(({ parent, canDecompile }) => canDecompile === (parent === null))).toBe(true);
    expect(functions.map(({ name, parent }) => [name, entries[parent!].name])).toEqual([
        ['gml_Script_scr_announce', 'gml_GlobalScript_scr_announce'],
        ['gml_Script_Shape', 'gml_GlobalScript_scr_button'],
        ['gml_Script_anon_Shape_gml_GlobalScript_scr_button_0_Shape_gml_GlobalScript_scr_button', 'gml_GlobalScript_scr_button'],
        ['gml_Script_describe_Shape_gml_GlobalScript_scr_button', 'gml_GlobalScript_scr_button'],
        ['gml_Script_Button', 'gml_GlobalScript_scr_button'],
        ['gml_Script____struct___0_Button_gml_GlobalScript_scr_button', 'gml_GlobalScript_scr_button'],
        [
            'gml_Script_anon____struct___0_Button_gml_GlobalScript_scr_button_1____struct___0_Button_gml_GlobalScript_scr_button',
            'gml_GlobalScript_scr_button',
        ],
        ['gml_Script_describe_Button_gml_GlobalScript_scr_button', 'gml_GlobalScript_scr_button'],
        ['gml_Script_scr_damage', 'gml_GlobalScript_scr_damage'],
        ['gml_Script_reset_scores', 'gml_GlobalScript_scr_scores'],
        ['gml_Script_anon_reset_scores_gml_GlobalScript_scr_scores_0_reset_scores_gml_GlobalScript_scr_scores', 'gml_GlobalScript_scr_scores'],
        ['gml_Script_text_width', 'gml_GlobalScript_scr_text'],
        ['gml_Script_text_center', 'gml_GlobalScript_scr_text'],
        ['gml_Script_take_hit_gml_Object_obj_enemy_Create_0', 'gml_Object_obj_enemy_Create_0'],
        ['gml_Script_anon_gml_Object_obj_enemy_Create_0_0_gml_Object_obj_enemy_Create_0', 'gml_Object_obj_enemy_Create_0'],
        ['gml_Script____struct___1_gml_Object_obj_enemy_Create_0', 'gml_Object_obj_enemy_Create_0'],
    ]);
    expect(globalScripts.map(code => entries[code].name)).toEqual([
        'gml_GlobalScript_scr_announce',
        'gml_GlobalScript_scr_button',
        'gml_GlobalScript_scr_damage',
        'gml_GlobalScript_scr_scores',
        'gml_GlobalScript_scr_text',
    ]);
    expect(entries[rooms[0].instances[0].preCreateCode!].name).toBe('gml_RoomCC_room0_0_PreCreate');
});

test.each([
    [
        'studio1',
        [
            ['lives_left', 1, 'gml_Room_room0_Create'],
        ],
    ],
    [
        'studio2',
        [
            ['lives_left', 1, 'gml_Room_room0_Create'],
            ['scores', 1, 'gml_Script_reset_scores', 'gml_GlobalScript_scr_scores'],
            ['rounds', 1, 'gml_Script_reset_scores', 'gml_GlobalScript_scr_scores'],
            ['last_round', 1, 'gml_Script_reset_scores', 'gml_GlobalScript_scr_scores'],
            [
                'resets',
                1,
                'gml_Script_anon_reset_scores_gml_GlobalScript_scr_scores_0_reset_scores_gml_GlobalScript_scr_scores',
                'gml_Script_reset_scores',
                'gml_GlobalScript_scr_scores',
            ],
            ['on_reset', 1, 'gml_Script_reset_scores', 'gml_GlobalScript_scr_scores'],
            ['last_text', 1, 'gml_Script_text_center', 'gml_GlobalScript_scr_text'],
            ['jumps', 2, 'gml_Object_obj_player_KeyPress_32'],
        ],
    ],
    ['studio2022', []],
    ['studio2024', [['hero', 1, 'gml_Object_obj_player_Step_0'], ['combo', 1, 'gml_Object_obj_player_Step_0']]],
] as const)('List returns the global variables of the %s game with the code that sets each first', async (game, expected) => {
    await open(1, games[game]);
    const { entries, variables } = list(1);

    expect(variables.map(({ name, setterCount, codes }) => [name, setterCount, ...codes.map(code => entries[code].name)])).toEqual(
        expected.map(variable => [...variable]),
    );
});

test.each(['studio1', 'studio2', 'studio2024'] as const)('the global variables of the %s game are the ones that its GML sets', async game => {
    await open(1, games[game]);

    const setNames = Object.values(decompileAll(engine, 1)).flatMap(text => {
        const { globalVariables } = readFunctions(text, game !== 'studio1');

        return [...new Set(globalVariables.filter(({ isSet }) => isSet).map(({ token }) => token.text))];
    });
    const setterCounts = [...Map.groupBy(setNames, name => name)].map(([name, codes]) => [name, codes.length]);

    expect(setterCounts.length).toBeGreaterThan(0);
    expect(list(1).variables.map(({ name, setterCount }) => [name, setterCount]).sort()).toEqual(setterCounts.sort());
});

test.each(['studio1', 'studio2'] as const)('every code entry of the %s game decompiles to its source', async studio => {
    await open(1, games[studio]);

    expect(decompileAll(engine, 1)).toEqual(await readSources('shared', studio));
});

test('an element of a global array in a GameMaker 2024.4 game decompiles to `global` and the names after it', async () => {
    await open(1, games.studio2024);

    expect(decompileAll(engine, 1)).toMatchObject(await readSources('studio2024'));
});

test('a constant of GameMaker 2022.3 decompiles to its name', async () => {
    await open(1, games.studio2022);

    expect(list(1).version).toBe('2022.3.0.0');
    expect(decompileAll(engine, 1)).toEqual(await readSources('studio2022'));
});

test('a template string of GameMaker 2023.4 decompiles to its source', async () => {
    await open(1, games.studio2023);

    expect(list(1).version).toBe('2023.4.0.0');
    expect(decompileAll(engine, 1)).toEqual(await readSources('studio2023'));
});

test('Read returns an error for a function that a script declares, whose text is in the script', async () => {
    await open(1, games.studio2);
    const index = list(1).entries.findIndex(({ parent }) => parent !== null);

    expect(readReply(engine.Read(1, index)).error).toBe('gml_Script_scr_announce is part of the code entry gml_GlobalScript_scr_announce.');
});

test('Read returns an error for an index without a code entry', async () => {
    await open(1, games.studio1);

    expect(readReply(engine.Read(1, 8)).error).toBe("studio1.win doesn't have a code entry with the index 8.");
    expect(readReply(engine.Read(1, -1)).error).toBe("studio1.win doesn't have a code entry with the index -1.");
});

test("Read returns an error for bytecode that doesn't decompile and still reads the next code entry", async () => {
    await open(1, new File([await breakFirstCode(games.studio1)], 'opcode.win'));

    expect(readReply(engine.Read(1, 0)).error).toBe("The engine can't write the GML of gml_Object_obj_player_Create_0.");
    expect(readReply<string>(engine.Read(1, 1)).value).toContain('if (keyboard_check(vk_left))');
});

test('Read returns an error for a code entry without a name', async () => {
    const bytes = await games.studio2.bytes();
    await open(1, games.studio2);
    const index = list(1).entries.findIndex(({ name }) => name === 'gml_GlobalScript_scr_damage');
    const { view, item } = findItem(bytes, 'CODE', index);
    view.setUint32(item, 0, true);
    await open(2, new File([bytes], 'nameless.win'));

    expect(list(2).entries[index]).toEqual({ name: null, parent: null, canDecompile: false });
    expect(readReply(engine.Read(2, index)).error).toBe(`nameless.win has a code entry without a name at the index ${index}.`);
});

test.each([
    [
        'studio1',
        'gml_Script_scr_damage',
        [['gml_Object_obj_player_Step_0', false], ['gml_Timeline_tl_intro_30', false], ['gml_Object_obj_player_Alarm_0', true]],
    ],
    // leaves out the timeline, which passes the number of scr_announce to another script
    [
        'studio1',
        'gml_Script_scr_announce',
        [['gml_Room_room0_Create', false], ['gml_Object_obj_player_Alarm_0', true], ['gml_Script_scr_damage', false]],
    ],
    [
        'studio2',
        'gml_Script_scr_damage',
        [['gml_Object_obj_player_Step_0', false], ['gml_Timeline_tl_intro_30', false], ['gml_GlobalScript_scr_damage', true]],
    ],
    ['studio2', 'gml_Script_text_width', [['gml_GlobalScript_scr_text', true]]],
    ['studio2023', 'gml_Script_write_score', [['gml_GlobalScript_scr_score', true], ['gml_Object_obj_player_Create_0', false]]],
    [
        'studio2024',
        'gml_Script_write_score',
        [['gml_GlobalScript_scr_score', true], ['gml_Object_obj_player_Create_0', false], ['gml_Object_obj_player_Step_0', false]],
    ],
] as const)('FindUsers finds the code entries of the %s game that call or push %s', async (game, name, expected) => {
    await open(1, games[game]);
    const { entries } = list(1);

    const users = readReply<CodeUser[]>(engine.FindUsers(1, entries.findIndex(entry => entry.name === name))).value!;

    expect(users.map(({ code, needsCheck }) => [entries[code].name, needsCheck])).toEqual(expected.map(user => [...user]));
});

test.each([
    ['studio1', 'FindGlobalUsers', 'lives_left', [['gml_Room_room0_Create', false], ['gml_Object_obj_player_Alarm_0', false]]],
    ['studio2', 'FindGlobalUsers', 'lives_left', [['gml_Room_room0_Create', false], ['gml_Object_obj_player_Draw_64', false]]],
    ['studio2', 'FindGlobalUsers', 'names', [['gml_GlobalScript_scr_scores', true]]],
    ['studio2', 'FindGlobalUsers', 'missing', []],
    ['studio1', 'FindAssetUsers', 'missing', []],
    ['studio2024', 'FindAssetUsers', 'obj_player', [['gml_Object_obj_player_Step_0', true]]],
] as const)('in the %s game %s finds the code entries with %s', async (game, method, name, expected) => {
    await open(1, games[game]);
    const { entries } = list(1);

    const users = readReply<CodeUser[]>(engine[method](1, name)).value!;

    expect(users.map(({ code, needsCheck }) => [entries[code].name, needsCheck])).toEqual(expected.map(user => [...user]));
});

test('FindUsers and FindAssetUsers find a number that a game before bytecode 15 pushes with the instruction for every type', async () => {
    const bytes = await games.studio1.bytes();
    const start = Buffer.from(bytes).indexOf('CODE') + 8;
    const end = start + new DataView(bytes.buffer).getUint32(start - 4, true);
    // changes the opcode of each `pushi.e` to `push.e`, which has the same length
    for (let index = start; index < end; index += 4) {
        if (bytes[index + 2] === 0x0f && bytes[index + 3] === 0x84) {
            bytes[index + 3] = 0xc0;
        }
    }
    await open(1, games.studio1);
    await open(2, new File([bytes], 'older.win'));

    expect(decompileAll(engine, 2).gml_Object_obj_player_Alarm_0).toContain('sprite_index = spr_enemy;');
    for (const name of ['spr_enemy', 'obj_player']) {
        expect(readReply(engine.FindAssetUsers(2, name))).toEqual(readReply(engine.FindAssetUsers(1, name)));
    }
    for (const index of list(1).entries.keys()) {
        expect(readReply(engine.FindUsers(2, index))).toEqual(readReply(engine.FindUsers(1, index)));
    }
});

test("FindUsers finds a call that a game's list of functions leaves out", async () => {
    const bytes = await games.studio2023.bytes();
    const view = new DataView(bytes.buffer);
    // leaves out the last of the 2 places that use `gml_Script_write_score`, the third function of the list
    const count = Buffer.from(bytes).indexOf('FUNC') + 12 + 2 * 12 + 4;
    expect(view.getUint32(count, true)).toBe(2);
    view.setUint32(count, 1, true);
    await open(1, new File([bytes], 'functions.win'));

    expect(decompileAll(engine, 1)).toEqual(await readSources('studio2023'));
    expect(readReply<CodeUser[]>(engine.FindUsers(1, 1)).value).toEqual([{ code: 0, needsCheck: true }, { code: 2, needsCheck: false }]);
});

test("ListStrings returns each entry's own strings with the entries around it", async () => {
    await open(1, games.studio2);
    const { entries } = list(1);

    const listed = readReply<CodeStrings[]>(engine.ListStrings(1)).value!;

    expect(listed.map(({ codes, strings }) => [...codes.map(code => entries[code].name), ...strings])).toEqual([
        ['gml_Room_room0_Create', 'welcome'],
        ['gml_Script_scr_announce', 'gml_GlobalScript_scr_announce', ': '],
        ['gml_Script_describe_Shape_gml_GlobalScript_scr_button', 'gml_Script_Shape', 'gml_GlobalScript_scr_button', 'function fake()'],
        [
            'gml_Script_anon____struct___0_Button_gml_GlobalScript_scr_button_1____struct___0_Button_gml_GlobalScript_scr_button',
            'gml_Script____struct___0_Button_gml_GlobalScript_scr_button',
            'gml_Script_Button',
            'gml_GlobalScript_scr_button',
            'Button',
        ],
        ['gml_Script_describe_Button_gml_GlobalScript_scr_button', 'gml_Script_Button', 'gml_GlobalScript_scr_button', 'Button'],
        ['gml_Script_scr_damage', 'gml_GlobalScript_scr_damage', 'héllo ✓'],
    ]);
});

test('FindUsers and ListStrings return an error for a closed game and FindUsers for an index without a code entry', async () => {
    await open(1, games.native);

    expect(readReply(engine.ListStrings(1))).toEqual({ value: [] });
    expect(readReply(engine.FindUsers(1, 0)).error).toBe("native.win doesn't have a code entry with the index 0.");
    expect(readReply(engine.ListStrings(2)).error).toBe("The GameMaker engine doesn't have an open file with the id 2.");
    expect(readReply(engine.FindUsers(2, 0)).error).toBe("The GameMaker engine doesn't have an open file with the id 2.");
});

test('Open returns an error for a game with the same code entry twice', async () => {
    const bytes = await games.studio2.bytes();
    const { view, pointer } = findItem(bytes, 'CODE', 3);
    view.setUint32(pointer, findItem(bytes, 'CODE', 0).item, true);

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
        objects: [],
        rooms: [{ name: 'room0', creationCode: null, instances: [] }],
        scripts: [],
        globalScripts: [],
        timelines: [],
        variables: [],
        resources: addedResources,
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
    // changes the count of the fonts to 0 because a font has 1 more field since bytecode 17
    const { view, pointer } = findItem(bytes, 'FONT', 0);
    view.setUint32(pointer - 4, 0, true);

    expect(await open(1, new File([bytes], 'newer.win'))).toEqual({ error: "newer.win has the bytecode version 18, which the engine can't read." });
});

test('a game that UndertaleModLib reports a warning for opens', async () => {
    const bytes = await games.studio2.bytes();
    const padded = new Uint8Array(bytes.length + 4);
    padded.set(bytes);

    // adds 4 zeros to the lengths of the last chunk and of FORM, which the last chunk doesn't use
    const view = new DataView(padded.buffer);
    const audio = Buffer.from(bytes).lastIndexOf('AUDO');
    view.setUint32(4, view.getUint32(4, true) + 4, true);
    view.setUint32(audio + 4, view.getUint32(audio + 4, true) + 4, true);

    expect(await open(1, new File([padded], 'padded.win'))).toEqual({ value: true });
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
        const index = list(fileId).entries.findIndex(entry => entry.name === name);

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

    for (const name of gameNames) {
        expect(await Bun.file(join(again, name)).bytes()).toEqual(await Bun.file(join(fixtureFolder, name)).bytes());
    }
    rmSync(again, { recursive: true, force: true });
}, 120000);
