import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { writeDocument } from './document';
import { games } from './fixture';
import { listRows } from './rows';
import { createGame, emptyListing, findPath, type GameCode, useGameMakerEngine, writeLinks, writeTargets } from './testing';

const connect = useGameMakerEngine();

// a game with 2 scripts, of which the second one declares 2 functions and a constructor with its own function
const scripts = { scr_hit: ['scr_hit'], scr_shapes: ['area', 'Shape', 'describe Shape'] };

for (const { place, code = { scripts }, at = 'obj_player Step', source, expected } of [
    {
        place: 'calls and values of global functions',
        source: 'scr_hit(1); script_execute(scr_hit, area(2)); list = [scr_hit]; shape = new Shape(3); hit = scr_hit;',
        expected: 'scr_hit<scr_hit>(1); script_execute(scr_hit<scr_hit>, area<scr_shapes area>(2)); list = [scr_hit<scr_hit>];'
            + ' shape = new Shape<scr_shapes Shape>(3); hit = scr_hit<scr_hit>;',
    },
    {
        place: 'the constructor that another one inherits from',
        code: { scripts: { scr_shapes: ['Shape', 'Button'] } },
        at: 'scr_shapes',
        source: 'function Shape(arg0) constructor {} function Button(arg0) : Shape(arg0) constructor {}',
        expected: 'function Shape(arg0) constructor {} function Button(arg0) : Shape<scr_shapes Shape>(arg0) constructor {}',
    },
    {
        place: 'a script of GameMaker: Studio 1',
        code: { oldScripts: ['scr_hit', 'scr_wait'] },
        at: 'scr_wait',
        source: 'scr_hit(argument0); script_execute(scr_wait);',
        expected: 'scr_hit<scr_hit>(argument0); script_execute(scr_wait<scr_wait>);',
    },
    {
        place: 'a function in a condition and in a template string, not in strings and comments',
        source: 'x = ok ? scr_hit : area; $"{scr_hit(1)} scr_hit"; "scr_hit()"; // scr_hit()\n/* scr_hit() */',
        expected: 'x = ok ? scr_hit<scr_hit> : area<scr_shapes area>; $"{scr_hit<scr_hit>(1)} scr_hit"; "scr_hit()"; // scr_hit()\n/* scr_hit() */',
    },
    {
        place: 'no name after a dot, no name of a struct member and no variable that gets a value',
        source: 'other.scr_hit(1); global.scr_hit = 1; loot = { scr_hit: 1, area: area }; scr_hit = 2;',
        expected: 'other.scr_hit(1); global.scr_hit = 1; loot = { scr_hit: 1, area: area<scr_shapes area> }; scr_hit = 2;',
    },
    {
        place: "no name of the code's own variable, also before the variable",
        source: 'scr_hit(1); if (ok) { var x = area(1), scr_hit = 2; } scr_hit(3);',
        expected: 'scr_hit(1); if (ok) { var x = area<scr_shapes area>(1), scr_hit = 2; } scr_hit(3);',
    },
    {
        place: "no name of a parameter, a variable or a static of the function around it, but the function's name outside of it",
        code: { scripts, objects: { obj_player: { Step: ['take', 'wait', 'jump'] } } },
        source: 'function take(scr_hit) { scr_hit(1); } function wait() { var scr_hit; scr_hit(2); }'
            + ' function jump() { static scr_hit = 1; scr_hit(3); } scr_hit(4);',
        expected: 'function take(scr_hit) { scr_hit(1); } function wait() { var scr_hit; scr_hit(2); }'
            + ' function jump() { static scr_hit = 1; scr_hit(3); } scr_hit<scr_hit>(4);',
    },
    {
        place: "a function of an event in the event's own code and in the event's functions",
        code: { objects: { obj_player: { Create: ['take_hit', 'jump'] } } },
        at: 'obj_player Create',
        source: 'take_hit(1); function take_hit(arg0) { jump(); } function jump() {} other.take_hit(2); inst.take_hit(3);',
        expected: 'take_hit<obj_player Create take_hit>(1); function take_hit(arg0) { jump<obj_player Create jump>(); } function jump() {}'
            + ' other.take_hit(2); inst.take_hit(3);',
    },
    {
        place: "the function of the event's own object when another object has a function of the same name",
        code: { objects: { obj_enemy: { Create: ['take_hit'], Step: [] }, obj_player: { Create: ['take_hit'], Step: [] } } },
        source: 'take_hit(1);',
        expected: 'take_hit<obj_player Create take_hit>(1);',
    },
    {
        place: 'no function of another object',
        code: { objects: { obj_enemy: { Create: ['take_hit'] }, obj_player: { Step: [] } } },
        source: 'take_hit(1);',
        expected: 'take_hit(1);',
    },
    {
        place: 'no name that 2 events of the object declare',
        code: { objects: { obj_player: { Create: ['take_hit'], Destroy: ['take_hit'], Step: [] } } },
        source: 'take_hit(1);',
        expected: 'take_hit(1);',
    },
    {
        place: 'no name that the event and another event of the object declare',
        code: { objects: { obj_player: { Create: ['take_hit'], Step: ['take_hit'] } } },
        source: 'function take_hit() {} take_hit(1);',
        expected: 'function take_hit() {} take_hit(1);',
    },
    {
        place: 'no name that a script and an event declare',
        code: { scripts, objects: { obj_player: { Create: ['scr_hit'], Step: [] } } },
        source: 'scr_hit(1); area(2);',
        expected: 'scr_hit(1); area<scr_shapes area>(2);',
    },
    {
        place: 'no name that 2 scripts declare',
        code: { scripts: { scr_first: ['area', 'hit'], scr_second: ['area', 'wait'] }, objects: { obj_player: { Step: [] } } },
        source: 'area(1); wait();',
        expected: 'area(1); wait<scr_second wait>();',
    },
    {
        place: "a constructor's function inside the constructor only",
        code: { scripts: { scr_shapes: ['Shape', 'describe Shape', 'draw Shape', 'Button', 'describe Button'] } },
        at: 'scr_shapes',
        source: 'function Shape() constructor { describe(); function describe() {} function draw() { describe(); } }'
            + ' function Button() constructor { describe(); draw(); function describe() {} } describe();',
        expected: 'function Shape() constructor { describe<scr_shapes describe>(); function describe() {}'
            + ' function draw() { describe<scr_shapes describe>(); } }'
            + ' function Button() constructor { describe<scr_shapes describe>(); draw(); function describe() {} } describe();',
    },
    {
        place: 'no function of the object where the code runs for another instance or a struct',
        code: { scripts, objects: { obj_player: { Create: ['take_hit'], Step: [] } } },
        source: 'with (other) { take_hit(1); scr_hit(2); } loot = { hit: take_hit, run: function() { take_hit(3); area(4); } }; take_hit(5);',
        expected: 'with (other) { take_hit(1); scr_hit<scr_hit>(2); }'
            + ' loot = { hit: take_hit, run: function() { take_hit(3); area<scr_shapes area>(4); } };'
            + ' take_hit<obj_player Create take_hit>(5);',
    },
    {
        place: 'no function of the object in a with without { }, but in the code after it',
        code: { scripts, objects: { obj_player: { Create: ['take_hit'], Step: [] } } },
        source: 'with (find(take_hit)) take_hit(1, {}, [take_hit]); take_hit(2); if (hp) { take_hit(3); } with (other) scr_hit(4);',
        expected: 'with (find(take_hit<obj_player Create take_hit>)) take_hit(1, {}, [take_hit]); take_hit<obj_player Create take_hit>(2);'
            + ' if (hp) { take_hit<obj_player Create take_hit>(3); } with (other) scr_hit<scr_hit>(4);',
    },
    {
        place: 'the functions after a with without { } that ends a function, declares a variable or returns',
        code: { scripts, objects: { obj_player: { Create: ['take_hit'], Step: [] } } },
        source: 'run = function() { with (other) take_hit(1); }; take_hit(2); with (other) var hit = [take_hit]; take_hit(hit);'
            + ' with (other) return take_hit(3); take_hit(4);',
        expected: 'run = function() { with (other) take_hit(1); }; take_hit<obj_player Create take_hit>(2); with (other) var hit = [take_hit];'
            + ' take_hit<obj_player Create take_hit>(hit); with (other) return take_hit(3); take_hit<obj_player Create take_hit>(4);',
    },
    {
        place: 'no member of an enum with the name of a function',
        source: 'area(Kind.area); global.Kind = Kind.scr_hit; enum Kind { scr_hit = 1, area = 2 }',
        expected: 'area<scr_shapes area>(Kind.area); global.Kind = Kind.scr_hit; enum Kind { scr_hit = 1, area = 2 }',
    },
    {
        place: 'functions in a template string at the start of an array and after the array',
        source: 'texts = [$"{scr_hit("area()", 1)}!", area]; scr_hit(2);',
        expected: 'texts = [$"{scr_hit<scr_hit>("area()", 1)}!", area<scr_shapes area>]; scr_hit<scr_hit>(2);',
    },
    {
        place: "no name of the variable that a catch gets, but the function's name in a function inside the catch",
        source: 'try { area(1); } catch (scr_hit) { show(scr_hit); log = function() { scr_hit(1); }; }',
        expected: 'try { area<scr_shapes area>(1); } catch (scr_hit) { show(scr_hit); log = function() { scr_hit<scr_hit>(1); }; }',
    },
    {
        place: "a constructor's static function in the constructor and in the constructor's functions",
        code: { scripts: { scr_shapes: ['Shape', 'area@Shape@gml_GlobalScript_scr_shapes', 'describe Shape'] } },
        at: 'scr_shapes',
        source: 'function Shape() constructor { size = area(); static area = function() {}; function describe() { area(); } } area();',
        expected: 'function Shape() constructor { size = area<scr_shapes area>(); static area = function() {};'
            + ' function describe() { area<scr_shapes area>(); } } area();',
    },
    {
        place: 'no name of a static function that a script declares too',
        code: { scripts: { scr_hit: ['scr_hit'], scr_shapes: ['Shape'] } },
        at: 'scr_shapes',
        source: 'function Shape() constructor { static scr_hit = function() {}; scr_hit(); } scr_hit();',
        expected: 'function Shape() constructor { static scr_hit = function() {}; scr_hit(); } scr_hit<scr_hit>();',
    },
    {
        place: "a function that the script's own code gets in that code only, because other instances call the script's functions",
        code: { scripts: { scr_run: ['walk', 'run@gml_GlobalScript_scr_run'] } },
        at: 'scr_run',
        source: 'run = function() {}; run(); function walk() { run(); }',
        expected: 'run = function() {}; run<scr_run run>(); function walk() { run(); }',
    },
    {
        place: 'functions in default values, in the arguments for the parent constructor and in a case',
        code: { scripts: { scr_shapes: ['Shape', 'Button', 'hit'] } },
        at: 'scr_shapes',
        source: 'function Button(arg0 = hit(1, 2), arg1 = [hit]) : Shape(hit(arg0)) constructor { switch (arg1) { case hit: hit(3); } }',
        expected: 'function Button(arg0 = hit<scr_shapes hit>(1, 2), arg1 = [hit<scr_shapes hit>])'
            + ' : Shape<scr_shapes Shape>(hit<scr_shapes hit>(arg0))'
            + ' constructor { switch (arg1) { case hit<scr_shapes hit>: hit<scr_shapes hit>(3); } }',
    },
    {
        place: "functions named like a JavaScript object's members",
        code: { scripts: { scr_names: ['toString', '__proto__'] }, objects: { obj_player: { Step: [] } } },
        source: 'toString(1); __proto__(2); hasOwnProperty(3);',
        expected: 'toString<scr_names toString>(1); __proto__<scr_names __proto__>(2); hasOwnProperty(3);',
    },
] as { place: string; code?: GameCode; at?: string; source: string; expected: string }[]) {
    test(`writeDocument links ${place}`, () => {
        const game = createGame({ objects: { obj_player: { Step: [] } }, ...code });

        const document = writeDocument(1, source, game, findPath(game.rows, at).key);

        expect(writeLinks(document, 1, game.rows)).toBe(`${expected}\n`);
    });
}

const step = 'gml_Object_obj_player_Step_0';

for (const { place, code = {}, at = 'obj_player Step', source, expected, locals = [] } of [
    {
        place: "a variable's names in the whole code to its first var, also before the var",
        source: 'show(total); var total = 2 * 3; total += 1; if (ok) { var total; } total = [total];',
        expected: 'show(total<L:0>); var total<=L:0> = 2 * 3; total<L:0> += 1; if (ok) { var total<L:0>; } total<L:0> = [total<L:0>];',
        locals: ['var total = 2 * 3'],
    },
    {
        place: 'the names of parameters',
        code: { objects: { obj_player: { Step: ['take'] } } },
        source: 'function take(arg0, arg1 = arg0) { arg0 = arg1; } arg0 = 1;',
        expected: 'function take<=obj_player Step take>(arg0<=L:0>, arg1<=L:1> = arg0<L:0>) { arg0<L:0> = arg1<L:1>; } arg0 = 1;',
        locals: ['function take(arg0, arg1 = arg0)', 'function take(arg0, arg1 = arg0)'],
    },
    {
        place: 'the names of loop variables, of a second variable, of a catch and of a static',
        source: 'for (var i = 0, last = [1, 2]; i < last; i++) {} try {} catch (error) { show(error); } static calls = 0; calls++;',
        expected: 'for (var i<=L:0> = 0, last<=L:1> = [1, 2]; i<L:0> < last<L:1>; i<L:0>++) {}'
            + ' try {} catch (error<=L:2>) { show(error<L:2>); } static calls<=L:3> = 0; calls<L:3>++;',
        locals: ['var i = 0', 'var last = [1, 2]', 'catch (error)', 'static calls = 0'],
    },
    {
        place: "no name in a function to a variable of the code around the function, but to the function's own",
        source: 'var total = 1; on_hit = function() { total = 2; }; on_miss = function() { var total = 3; }; total = 4;',
        expected: 'var total<=L:0> = 1; on_hit = function() { total = 2; }; on_miss = function() { var total<=L:1> = 3; }; total<L:0> = 4;',
        locals: ['var total = 1', 'var total = 3'],
    },
    {
        place: 'names in a with and in a struct to a variable, not a name after a dot and not the name of a struct member',
        source: 'var total = 1; with (other) { total = 2; } loot = { total: total, coins: other.total }; other.total = 3;',
        expected: 'var total<=L:0> = 1; with (other) { total<L:0> = 2; } loot = { total: total<L:0>, coins: other.total }; other.total = 3;',
        locals: ['var total = 1'],
    },
    {
        place: 'the names of parameters that a script and a sprite have too',
        code: { scripts: { scr_hit: ['scr_hit'] }, objects: { obj_player: { Step: ['take'] } }, sprites: ['spr_enemy'] },
        source: 'function take(scr_hit, spr_enemy) { scr_hit(spr_enemy); } scr_hit(spr_enemy);',
        expected: 'function take<=obj_player Step take>(scr_hit<=L:0>, spr_enemy<=L:1>) { scr_hit<L:0>(spr_enemy<L:1>); }'
            + ' scr_hit<scr_hit>(spr_enemy<spr_enemy>);',
        locals: ['function take(scr_hit, spr_enemy)', 'function take(scr_hit, spr_enemy)'],
    },
    {
        place: 'the names of parameters of a function whose declaration is too long to show',
        code: { objects: { obj_player: { Step: ['take'] } } },
        source: `function take(arg0, arg1 = "${'long '.repeat(30)}") { arg1 = arg0; }`,
        expected: `function take<=obj_player Step take>(arg0<=L:0>, arg1<=L:1> = "${'long '.repeat(30)}") { arg1<L:1> = arg0<L:0>; }`,
        locals: ['arg0', 'arg1'],
    },
    {
        place: 'the names of variables with a value on 2 lines and a long value, which their declarations leave out',
        source: `var loot = {\n coins: 1\n}; var text = "${'long '.repeat(30)}";`,
        expected: `var loot<=L:0> = {\n coins: 1\n}; var text<=L:1> = "${'long '.repeat(30)}";`,
        locals: ['var loot', 'var text'],
    },
    {
        place: 'the names of a variable that gets a function with a row to the function',
        code: { objects: { obj_player: { Step: ['draw'] } } },
        source: 'var draw = function(arg0) {}; draw(1); draw = 2;',
        expected: 'var draw<=obj_player Step draw> = function(arg0<=L:0>) {}; draw<obj_player Step draw>(1); draw<obj_player Step draw> = 2;',
        locals: ['draw = function(arg0)'],
    },
    {
        place: 'a global variable to the first place that sets it in the only code that does',
        code: { variables: { lives: [step] } },
        source: 'if (global.lives == 1) { show(global.lives.count); } global.lives.count = 2; global.lives += 1; global.lives = 3;',
        expected: 'if (global.lives<obj_player Step global.lives> == 1) { show(global.lives<obj_player Step global.lives>.count); }'
            + ' global.lives<obj_player Step global.lives>.count = 2; global.lives<=obj_player Step global.lives> += 1;'
            + ' global.lives<obj_player Step global.lives> = 3;',
    },
    {
        place: 'a global variable to the place that sets it and not to a place that sets an element of its array',
        code: { variables: { marks: [step] } },
        source: 'global.marks[| 0] = 1; global.marks[arg[1], 2][3] = 1; --global.marks[0]; global.marks = 2;',
        expected: 'global.marks<obj_player Step global.marks>[| 0] = 1; global.marks<obj_player Step global.marks>[arg[1], 2][3] = 1;'
            + ' --global.marks<obj_player Step global.marks>[0]; global.marks<=obj_player Step global.marks> = 2;',
    },
    {
        place: 'a global variable to the place that counts it up or down before its name',
        code: { variables: { lives: [step], hits: [step] } },
        source: 'x = global.lives; ++global.lives; y = -global.hits; --global.hits;',
        expected: 'x = global.lives<obj_player Step global.lives>; ++global.lives<=obj_player Step global.lives>;'
            + ' y = -global.hits<obj_player Step global.hits>; --global.hits<=obj_player Step global.hits>;',
    },
    {
        place: 'a global variable to the place that sets it and not to a place that counts up a part of its value',
        code: { variables: { stats: [step] } },
        source: 'x = ++global.stats.count; ++global.stats[0].count; global.stats = 1;',
        expected: 'x = ++global.stats<obj_player Step global.stats>.count; ++global.stats<obj_player Step global.stats>[0].count;'
            + ' global.stats<=obj_player Step global.stats> = 1;',
    },
    {
        place: 'a global variable to the other code that sets it',
        code: { objects: { obj_player: { Create: [], Step: [] } }, variables: { lives: ['gml_Object_obj_player_Create_0'] } },
        source: 'show(global.lives); lives = 1; other.lives = 2;',
        expected: 'show(global.lives<obj_player Create global.lives>); lives = 1; other.lives = 2;',
    },
    {
        place: 'a global variable to the function of a script that sets it',
        code: { scripts: { scr_save: ['save', 'load'] }, variables: { slot: ['gml_Script_load'] } },
        at: 'scr_save',
        source: 'function save() { return global.slot; } function load() { global.slot = 1; }',
        expected: 'function save<=scr_save save>() { return global.slot<scr_save load global.slot>; }'
            + ' function load<=scr_save load>() { global.slot<=scr_save load global.slot> = 1; }',
    },
    {
        place: 'a global variable without a definition when 2 code entries set it and when none does',
        code: { objects: { obj_player: { Create: [], Step: [] } }, variables: { hits: ['gml_Object_obj_player_Create_0', step] } },
        source: 'global.hits = global.volume;',
        expected: 'global.hits<|1:global.hits> = global.volume<|1:global.volume>;',
    },
    {
        place: 'the name of an object and of a sprite with a row, not of an object without code',
        code: { objects: { obj_player: { Step: [] }, obj_wall: {} }, sprites: ['spr_enemy'] },
        source: 'sprite_index = spr_enemy; x = obj_player.x; with (obj_player) {} instance_create(obj_wall);',
        expected: 'sprite_index = spr_enemy<spr_enemy>; x = obj_player<obj_player>.x; with (obj_player<obj_player>) {} instance_create(obj_wall);',
    },
    {
        place: 'no name of a sprite after a dot, before the colon in a struct and for a name that a second row has',
        code: { sprites: ['spr_enemy', 'spr_wall', 'spr_wall', 'obj_player'] },
        source: 'x = other.spr_enemy; loot = { spr_enemy: spr_enemy }; y = [spr_wall, obj_player]; switch (y) { case spr_enemy: }',
        expected: 'x = other.spr_enemy; loot = { spr_enemy: spr_enemy<spr_enemy> }; y = [spr_wall, obj_player];'
            + ' switch (y) { case spr_enemy<spr_enemy>: }',
    },
    {
        place: 'no variable to an extension of the same name, which code only has in strings',
        code: { sprites: ['spr_enemy'], extensions: ['gamepad', 'spr_enemy'] },
        source: 'gamepad = 1; x = gamepad; sprite_index = spr_enemy;',
        expected: 'gamepad = 1; x = gamepad; sprite_index = spr_enemy<spr_enemy>;',
    },
] as { place: string; code?: GameCode; at?: string; source: string; expected: string; locals?: string[] }[]) {
    test(`writeDocument points ${place}`, () => {
        const game = createGame({ objects: { obj_player: { Step: [] } }, ...code });

        const document = writeDocument(1, source, game, findPath(game.rows, at).key);

        expect(writeTargets(document, 1, game.rows)).toBe(`${expected}\n`);
        expect(document.locals).toEqual(locals);
    });
}

test('writeDocument points a global variable in the second event that shares the code to the row below the first event', () => {
    const entries = [{ name: 'gml_Object_obj_door_Create_0', parent: null, canDecompile: true }];
    const objects = [{ name: 'obj_door', events: [{ type: 0, subtype: 0, code: 0 }, { type: 1, subtype: 0, code: 0 }] }];
    const variables = [{ name: 'is_open', setterCount: 1, codes: [0] }];
    const game = { name: 'data.win', note: '', hasEscapes: true, ...listRows({ ...emptyListing, entries, objects, variables }) };
    const writeEvent = (path: string) => writeTargets(writeDocument(1, 'global.is_open = 1;', game, findPath(game.rows, path).key), 1, game.rows);

    expect(writeEvent('obj_door Create')).toBe('global.is_open<=obj_door Create global.is_open> = 1;\n');
    expect(writeEvent('obj_door Destroy')).toBe('global.is_open<obj_door Create global.is_open> = 1;\n');
});

test("writeDocument links 2 functions of the same name inside their own constructors to each constructor's function", () => {
    const game = createGame({ scripts: { scr_shapes: ['Shape', 'describe Shape', 'Button', 'describe Button'] } });
    const source = 'function Shape() constructor { describe(); function describe() {} }'
        + ' function Button() constructor { describe(); function describe() {} }';

    const { targets } = writeDocument(1, source, game, findPath(game.rows, 'scr_shapes').key);

    // has each function's target once for the declaration and the use, after the script's own target
    expect(targets).toHaveLength(5);
});

test.each([
    ['studio1', 'obj_player Step', 'scr_damage<scr_damage>(id, 3);'],
    ['studio1', 'tl_intro Moment 30', 'script_execute(scr_damage<scr_damage>, id, 0);'],
    ['studio1', 'obj_player Alarm 0', 'script_exists(scr_announce<scr_announce>)'],
    ['studio1', 'room0 Creation Code', 'scr_announce<scr_announce>("welcome", global.lives_left);'],
    ['studio2', 'obj_player Step', 'scr_damage<scr_damage>(id, 3);'],
    ['studio2', 'tl_intro Moment 30', 'script_execute(scr_damage<scr_damage>, id, 0);'],
    ['studio2', 'obj_enemy Step', 'take_hit<obj_enemy Create take_hit>(1);'],
    ['studio2', 'obj_enemy Step', 'button = new Button<scr_button Button>(2);'],
    ['studio2', 'scr_button', 'function Button(arg0) : Shape<scr_button Shape>(arg0) constructor'],
    ['studio2', 'scr_text', 'return text_width<scr_text text_width>(arg0) / 2;'],
    ['studio2023', 'obj_player Create', 'text = $"{write_score<scr_score write_score>(1)}!";'],
    ['studio2024', 'obj_player Step', 'handler = write_score<scr_score write_score>;\nscript_execute(write_score<scr_score write_score>, 2);'],
] as const)('the GML of a %s game links the functions of %s', async (game, path, expected) => {
    const engine = connect();
    const fileId = await engine.open('data.win', games[game]);
    const rows = readRows(await engine.list(fileId));

    const document = await engine.read(fileId, findPath(rows, path).key, 'gml');

    expect(writeLinks(document, fileId, rows)).toContain(expected);
});

test.each([
    ['studio1', 'obj_player Alarm 0', 'steps = global.lives_left<room0 Creation Code global.lives_left>;\n    sprite_index = spr_enemy<spr_enemy>;'],
    ['studio1', 'obj_player Alarm 0', 'global.marks<|1:global.marks>[1, 2] = steps;'],
    ['studio1', 'scr_damage', 'var total<=L:1> = argument1 * 2;\nif (target<L:0>.hp > total<L:1>)'],
    ['studio1', 'scr_damage', 'instance_create(target<L:0>.x + i<L:2>, target<L:0>.y, obj_player<obj_player>);'],
    ['studio2', 'obj_player Draw GUI', 'draw_text(8, 24, global.lives_left<room0 Creation Code global.lives_left>);'],
    ['studio2', 'obj_player Key Press - Space', 'global.jumps<|1:global.jumps> += 1;'],
    ['studio2', 'obj_player Collision with obj_enemy', 'other.take_hit(global.damage<|1:global.damage>);'],
    ['studio2', 'scr_text', 'global.last_text<=scr_text text_center global.last_text> = arg0<L:1>;'],
    ['studio2', 'scr_scores', 'global.scores<=scr_scores reset_scores global.scores> = names;\n    global.scores<scr_scores reset_scores global.scores>[1] = 0;'],
    ['studio2', 'scr_damage', 'instance_create_depth(arg0<L:0>.x + i<L:3>, arg0<L:0>.y, 0, obj_player<obj_player>);'],
    ['studio2024', 'obj_player Step', 'global.hero<=obj_player Step global.hero> = obj_player<obj_player>;'],
] as const)('the GML of a %s game points the variables and the assets of %s at their rows', async (game, path, expected) => {
    const engine = connect();
    const fileId = await engine.open('data.win', games[game]);
    const rows = readRows(await engine.list(fileId));

    const document = await engine.read(fileId, findPath(rows, path).key, 'gml');

    expect(writeTargets(document, fileId, rows)).toContain(expected);
});
