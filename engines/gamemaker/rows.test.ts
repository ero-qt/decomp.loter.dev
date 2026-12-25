import { readRows, type Row } from '#contract/rows';
import { hasModifier } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { games } from './fixture';
import { type GameListing, listRows, writeNote } from './rows';
import { emptyListing, useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

// writes the entries of a listing from the name and the parent of each
function writeEntries(...entries: [name: string | null, parent?: number][]): GameListing['entries'] {
    return entries.map(([name, parent = null]) => ({ name, parent, canDecompile: name !== null && parent === null }));
}

// writes each row with its kind and its detail below the row that contains it, 2 spaces further to the right
function writeTree(rows: Row[]): string[] {
    const depths: number[] = [];
    for (const { parent } of rows) {
        depths.push(parent < 0 ? 0 : depths[parent] + 1);
    }

    return rows.map(({ kind, name, detail }, index) => `${'  '.repeat(depths[index])}${kind} ${name}${detail && ` (${detail})`}`);
}

function listTree(listing: GameListing): string[] {
    return writeTree(listRows(listing).rows);
}

async function openGame(file: File) {
    const engine = connect();
    const listing = await engine.list(await engine.open(file.name, file));

    return { note: listing.note, tree: writeTree(readRows(listing)) };
}

test('rows of a GameMaker: Studio 1.4 game are its resources, objects with their events, rooms, scripts and timelines', async () => {
    expect(await openGame(games.studio1)).toEqual({
        note: '',
        tree: [
            'section Resources',
            '  folder Sprites',
            '    resource spr_enemy (32 x 48, 2 frames)',
            '  folder Backgrounds',
            '    resource bg_ground',
            '  folder Fonts',
            '    resource fnt_menu (Arial 12)',
            '  folder Paths',
            '    resource pth_patrol',
            '  folder Shaders',
            '    resource shd_flash',
            '  folder Extensions',
            '    resource ext_gamepad',
            'folder Objects',
            '  class obj_player',
            '    event Create',
            '    event Alarm 0',
            '    event Step',
            'folder Rooms',
            '  resource room0',
            '    event Creation Code',
            '      variable global.lives_left',
            '    event obj_player 100000 (Creation Code)',
            'folder Scripts',
            '  function scr_announce',
            '  function scr_damage',
            'folder Timelines',
            '  resource tl_intro',
            '    event Moment 30',
        ],
    });
});

test('rows of a GameMaker Studio 2.3 game have the functions and the global variables below the code that declares them', async () => {
    expect(await openGame(games.studio2)).toEqual({
        note: '',
        tree: [
            'section Resources',
            '  folder Sprites',
            '    resource spr_enemy (32 x 48, 2 frames)',
            '    resource spr_player (1 x 1)',
            '  folder Tile Sets',
            '    resource bg_ground',
            '  folder Sounds',
            '    resource snd_hit',
            '  folder Fonts',
            '    resource fnt_menu (Arial 12)',
            '  folder Paths',
            '    resource pth_patrol',
            '  folder Shaders',
            '    resource shd_flash',
            '  folder Extensions',
            '    resource ext_gamepad',
            'folder Objects',
            '  class obj_player',
            '    event Create',
            '    event Alarm 0',
            '    event Step',
            '    event Collision with obj_enemy',
            '    event Draw GUI',
            '    event Key Press - Space',
            '  class obj_enemy',
            '    event Create',
            '      function take_hit',
            '    event Destroy',
            '    event Step',
            'folder Rooms',
            '  resource room0',
            '    event Creation Code',
            '      variable global.lives_left',
            '    event obj_player 100000 (Creation Code)',
            '    event obj_player 100000 (Pre-Create)',
            'folder Scripts',
            '  function scr_announce',
            '  resource scr_button',
            '    function Shape',
            '    function describe',
            '    function Button',
            '    function describe',
            '  function scr_damage',
            '  resource scr_scores',
            '    function reset_scores',
            '      variable global.scores',
            '      variable global.rounds',
            '      variable global.last_round',
            '      variable global.resets',
            '      variable global.on_reset',
            '  resource scr_text',
            '    function text_width',
            '    function text_center',
            '      variable global.last_text',
            'folder Timelines',
            '  resource tl_intro',
            '    event Moment 30',
        ],
    });
});

test('rows of a native game are its resources and its note names the files with the code', async () => {
    expect(await openGame(games.native)).toEqual({
        note: "compiled to native code, which is in the game's .exe or .so file",
        tree: [
            'section Resources',
            '  folder Sprites',
            '    resource spr_enemy (32 x 48, 2 frames)',
            '  folder Tile Sets',
            '    resource bg_ground',
            '  folder Fonts',
            '    resource fnt_menu (Arial 12)',
            '  folder Paths',
            '    resource pth_patrol',
            '  folder Shaders',
            '    resource shd_flash',
            '  folder Extensions',
            '    resource ext_gamepad',
        ],
    });
});

test("a resource's detail leaves out what its name shows, 1 frame and what the game doesn't have", () => {
    const resources = {
        ...emptyListing.resources,
        sprites: [
            { name: 'spr_one', width: 8, height: 16, frames: 1 },
            { name: 'spr_none', width: 0, height: 0, frames: 0 },
            { name: 'spr_flash', width: 1920, height: 1080, frames: null },
        ],
        sounds: [
            { name: 'snd_hit', type: '.wav', file: 'snd_hit.wav' },
            { name: 'snd_jump', type: '.ogg', file: 'snd_jump' },
            { name: 'mus_menu', type: '.ogg', file: 'menu theme.ogg' },
            { name: 'snd_lost', type: null, file: null },
            { name: 'snd_step', type: '.wav', file: 'snd_step.ogg' },
            { name: 'snd_old', type: null, file: 'snd_old' },
            { name: null, type: '.ogg', file: 'null.ogg' },
        ],
        fonts: [
            { name: 'fnt_small', fontName: 'Comic Sans MS', size: 7.5 },
            { name: 'fnt_broken', fontName: 'Arial', size: null },
            { name: 'fnt_nameless', fontName: null, size: 9 },
            { name: 'fnt_empty', fontName: '', size: 0 },
        ],
    };

    expect(listTree({ ...emptyListing, resources })).toEqual([
        'section Resources',
        '  folder Sprites',
        '    resource spr_one (8 x 16)',
        '    resource spr_none (0 x 0, 0 frames)',
        '    resource spr_flash (1920 x 1080)',
        '  folder Sounds',
        '    resource snd_hit',
        '    resource snd_jump',
        '    resource mus_menu (menu theme.ogg)',
        '    resource snd_lost',
        '    resource snd_step (snd_step.ogg)',
        '    resource snd_old',
        '    resource (no name) (null.ogg)',
        '  folder Fonts',
        '    resource fnt_small (Comic Sans MS 7.5)',
        '    resource fnt_broken (Arial)',
        '    resource fnt_nameless (9)',
        '    resource fnt_empty',
    ]);
});

test("each type of the newer versions has its folder and a resource without a name shows that it doesn't have one", () => {
    const resources = { ...emptyListing.resources, sequences: ['seq_intro'], animationCurves: [null], particleSystems: ['ps_smoke'] };

    expect(listTree({ ...emptyListing, resources })).toEqual([
        'section Resources',
        '  folder Sequences',
        '    resource seq_intro',
        '  folder Animation Curves',
        '    resource (no name)',
        '  folder Particle Systems',
        '    resource ps_smoke',
    ]);
});

test.each([
    ['1.4.0.9999', 'Backgrounds'],
    ['2.0.0.0', 'Tile Sets'],
    ['2024.11.0.0', 'Tile Sets'],
])('backgrounds of a game with the version %s are in the folder %s', (version, folder) => {
    const resources = { ...emptyListing.resources, backgrounds: ['bg_ground'] };

    expect(listTree({ ...emptyListing, version, resources })).toEqual(['section Resources', `  folder ${folder}`, '    resource bg_ground']);
});

test("a resource doesn't have a document and the facts of each resource are at its own row", () => {
    const resources = {
        ...emptyListing.resources,
        sprites: [{ name: 'same', width: 1, height: 2, frames: 1 }, { name: 'same', width: 3, height: 4, frames: null }],
        paths: ['same'],
    };
    const { rows, codes, facts } = listRows({ ...emptyListing, resources });

    expect(rows.some(({ flags }) => hasModifier(flags, 'document'))).toBe(false);
    expect(codes.size).toBe(0);
    expect(rows.map(({ key }) => [key, facts.get(key)])).toEqual([
        [0, undefined],
        [1, undefined],
        [2, [['size', '1 x 2'], ['frames', '1']]],
        [3, [['size', '3 x 4']]],
        [4, undefined],
        [5, []],
    ]);
});

test("a game without resources and code doesn't have rows", () => {
    expect(listTree(emptyListing)).toEqual([]);
});

test('code entries that nothing points to are in the folder Other Code with their functions', () => {
    const entries = writeEntries(['gml_Object_obj_old_Create_0'], ['gml_Script_reset_gml_Object_obj_old_Create_0', 0]);

    expect(listTree({ ...emptyListing, entries })).toEqual([
        'folder Other Code',
        '  resource gml_Object_obj_old_Create_0',
        '    function reset',
    ]);
});

test("functions that the compiler named don't have a row in older and newer versions", () => {
    const entries = writeEntries(
        ['gml_GlobalScript_scr_button'],
        ['gml_Script_Button', 0],
        ['gml_Script_anon_Button_gml_GlobalScript_scr_button_118_Button_gml_GlobalScript_scr_button', 0],
        ['gml_Script____struct___12_gml_GlobalScript_scr_button', 0],
        ['gml_Script_anon@210@scr_button', 0],
        ['gml_Script_draw@anon@320@Button@scr_button', 0],
        ['gml_Script____struct___13@scr_button', 0],
        ['gml_Script_anon_effect', 0],
        ['gml_Script_measure@Button@scr_button', 0],
        ['gml_Script_anon_0D4F802E_0', 0],
        ['gml_Script_draw_anon_0D4F802E_0_gml_GlobalScript_scr_button', 0],
    );

    expect(listTree({ ...emptyListing, entries, globalScripts: [0] })).toEqual([
        'folder Scripts',
        '  resource scr_button',
        '    function Button',
        '    function anon_effect',
        '    function measure',
    ]);
});

test("functions inside a function that the compiler named don't have a row in older versions either", () => {
    const entries = writeEntries(
        ['gml_Object_obj_door_Create_0'],
        ['gml_Script_open_gml_Object_obj_door_Create_0', 0],
        ['gml_Script_anon_gml_Object_obj_door_Create_0_42_gml_Object_obj_door_Create_0', 0],
        ['gml_Script_close_anon_gml_Object_obj_door_Create_0_42_gml_Object_obj_door_Create_0', 0],
        ['gml_Script_play_anon_effect_gml_Object_obj_door_Create_0', 0],
    );
    const objects = [{ name: 'obj_door', events: [{ type: 0, subtype: 0, code: 0 }] }];

    expect(listTree({ ...emptyListing, entries, objects })).toEqual([
        'folder Objects',
        '  class obj_door',
        '    event Create',
        '      function open',
        '      function play_anon_effect',
    ]);
});

test('a function inside a function of a script leaves out the name of the function around it in older versions', () => {
    const entries = writeEntries(
        ['gml_GlobalScript_scr_button'],
        ['gml_Script_Button', 0],
        ['gml_Script_draw_Button_gml_GlobalScript_scr_button', 0],
        ['gml_Script_line_draw_Button_gml_GlobalScript_scr_button', 0],
        ['gml_Script_BigButton', 0],
        ['gml_Script_draw_big_BigButton_gml_GlobalScript_scr_button', 0],
        ['gml_Script_reset_Button', 0],
    );

    expect(listTree({ ...emptyListing, entries, globalScripts: [0] })).toEqual([
        'folder Scripts',
        '  resource scr_button',
        '    function Button',
        '    function draw',
        '    function line',
        '    function BigButton',
        '    function draw_big',
        '    function reset_Button',
    ]);
});

test('only the row of a code entry has its own document, whose code is the entry with the functions below the row', () => {
    const entries = writeEntries(['gml_Object_obj_door_Create_0'], ['gml_Script_open_gml_Object_obj_door_Create_0', 0], ['gml_Room_menu_Create']);
    const objects = [{ name: 'obj_door', events: [{ type: 0, subtype: 0, code: 0 }, { type: 1, subtype: 0, code: 0 }] }];
    const rooms = [{ name: 'menu', creationCode: 2, instances: [] }];
    const { rows, codes } = listRows({ ...emptyListing, entries, objects, rooms });

    expect(rows.filter(({ flags }) => hasModifier(flags, 'document')).map(({ name }) => name)).toEqual(['Create', 'Destroy', 'Creation Code']);
    expect([...codes].map(([key, { entry, functions }]) => [key, entry, functions.map(({ row }) => row.key)])).toEqual([
        [2, 0, [3]],
        [4, 0, []],
        [7, 2, []],
    ]);
});

test('a script with only the function of its name has the document that declares the function at its own row', () => {
    const entries = writeEntries(['gml_GlobalScript_scr_hit'], ['gml_Script_scr_hit', 0]);
    const { rows, codes } = listRows({ ...emptyListing, entries, globalScripts: [0] });

    expect(rows[1]).toMatchObject({ kind: 'function', name: 'scr_hit' });
    expect(codes.get(1)).toEqual({ entry: 0, functions: [{ row: rows[1], entry: 1, isOutermost: true }], variables: [] });
});

test('a function and a global variable have a row below the first event that shares the code entry and not below the second', () => {
    const entries = writeEntries(
        ['gml_Object_obj_door_Create_0'],
        ['gml_GlobalScript_scr_hit'],
        ['gml_Script_scr_hit', 1],
        ['gml_Script_open_gml_Object_obj_door_Create_0', 0],
    );
    const objects = [{ name: 'obj_door', events: [{ type: 0, subtype: 0, code: 0 }, { type: 1, subtype: 0, code: 0 }] }];
    const variables = [{ name: 'is_open', setterCount: 1, codes: [0] }, { name: 'hits', setterCount: 1, codes: [2, 1] }];

    expect(listTree({ ...emptyListing, entries, objects, globalScripts: [1], variables })).toEqual([
        'folder Objects',
        '  class obj_door',
        '    event Create',
        '      function open',
        '      variable global.is_open',
        '    event Destroy',
        'folder Scripts',
        '  function scr_hit',
        '    variable global.hits',
    ]);
});

test('a global variable that a function without a row sets has a row below the function around it', () => {
    const entries = writeEntries(
        ['gml_Object_obj_door_Create_0'],
        ['gml_Script_open_gml_Object_obj_door_Create_0', 0],
        ['gml_Script_anon_open_gml_Object_obj_door_Create_0_42_open_gml_Object_obj_door_Create_0', 0],
    );
    const variables = [{ name: 'is_open', setterCount: 1, codes: [2, 1, 0] }];

    expect(listTree({ ...emptyListing, entries, variables })).toEqual([
        'folder Other Code',
        '  resource gml_Object_obj_door_Create_0',
        '    function open',
        '      variable global.is_open',
    ]);
});

test("a global variable that 2 code entries set or that code without a row sets doesn't have a row", () => {
    const entries = writeEntries(['gml_Object_obj_door_Create_0'], [null]);
    const variables = [{ name: 'hits', setterCount: 2, codes: [0] }, { name: 'is_open', setterCount: 1, codes: [1] }];

    expect(listTree({ ...emptyListing, entries, variables })).toEqual(['folder Other Code', '  resource gml_Object_obj_door_Create_0']);
});

test("a script's row leaves out the prefix that the compiler adds, also for a script without a name", () => {
    const entries = writeEntries(['gml_Script_ext_save'], ['gml_Script_scr_load'], ['gml_GlobalScript_scr_menu'], ['gml_Script_menu_open', 2]);
    const scripts = [{ name: 'gml_Script_ext_save', code: 0 }, { name: null, code: 1 }, { name: 'gml_GlobalScript_scr_menu', code: 2 }];

    expect(listTree({ ...emptyListing, entries, scripts, globalScripts: [2] })).toEqual([
        'folder Scripts',
        '  function ext_save',
        '  function scr_load',
        '  resource scr_menu',
        '    function menu_open',
    ]);
});

test("a script takes the name of the game's script and a script file without a function isn't a function", () => {
    const entries = writeEntries(['gml_GlobalScript_scr_macros'], ['gml_Script_scr_hit'], ['gml_GlobalScript_scr_Hit'], ['gml_Script_scr_hit', 2]);
    const scripts = [{ name: 'scr_macros', code: 0 }, { name: 'scr_hit', code: 1 }, { name: 'gml_Script_scr_hit', code: 3 }];

    expect(listTree({ ...emptyListing, entries, scripts, globalScripts: [0, 2] })).toEqual([
        'folder Scripts',
        '  resource scr_macros',
        '  function scr_hit',
        '  resource scr_Hit',
        '    function scr_hit',
    ]);
});

test("a code entry without a name doesn't have a row and the note counts it", () => {
    const entries = writeEntries([null], ['gml_Object_obj_player_Step_0'], [null]);
    const objects = [
        { name: 'obj_ghost', events: [{ type: 0, subtype: 0, code: 0 }] },
        { name: null, events: [{ type: 3, subtype: 0, code: 1 }] },
    ];
    const listing = { ...emptyListing, entries, objects };

    expect(listTree(listing)).toEqual(['folder Objects', '  class (no name)', '    event Step']);
    expect(writeNote(listing)).toBe('2 code entries without a name not shown');
    expect(writeNote({ ...listing, entries: writeEntries([null]) })).toBe('1 code entry without a name not shown');
});

test('rows of a game with 100,000 code entries list in a few seconds', () => {
    const entries = writeEntries(...Array.from({ length: 100000 }, (_, index): [string] => [`gml_Object_obj_${index}_Create_0`]));
    const objects = entries.map((_, index) => ({ name: `obj_${index}`, events: [{ type: 0, subtype: 0, code: index }] }));
    const start = performance.now();

    const { rows } = listRows({ ...emptyListing, entries, objects });

    expect(rows).toHaveLength(200001);
    expect(performance.now() - start).toBeLessThan(5000);
});
