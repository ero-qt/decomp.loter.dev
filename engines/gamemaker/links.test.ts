import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { writeDocument } from './document';
import { games } from './fixture';
import { createGame, findPath, type GameCode, useGameMakerEngine, writeLinks } from './testing';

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
