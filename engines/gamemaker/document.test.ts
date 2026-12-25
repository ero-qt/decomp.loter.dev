import { type Document, formatTarget, parseTarget, readTokens } from '#contract/document';
import { findDocumentRow, readRows, type Row } from '#contract/rows';
import { hasModifier, modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { findDeclaration, writeDocument } from './document';
import { games } from './fixture';
import type { OpenGame } from './rows';
import { createGame, findPath, useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

// makes a game with an event that declares the functions
function createEvent(...functionNames: string[]): [game: OpenGame, key: number] {
    const game = createGame({ objects: { obj_player: { Create: functionNames } } });

    return [game, findPath(game.rows, 'obj_player Create').key];
}

// reads each declaration of a row as the row's name, the text's line up to the token and the token's text
function readDeclarations({ text, ...document }: Document, fileId: number, rows: Row[]): [name: string, before: string, text: string][] {
    const declarations = readTokens({ text, ...document }).filter(({ flags, target }) => flags !== 0 && 'fileId' in parseTarget(target!));

    return declarations.map(({ start, length, kind, flags, target }) => {
        const row = rows.find(({ key }) => formatTarget({ fileId, key }) === target)!;
        expect([kind, modifiersOf(flags)]).toEqual([row.kind, ['declaration']]);

        return [row.name, text.slice(text.lastIndexOf('\n', start - 1) + 1, start), text.slice(start, start + length)];
    });
}

function declare(source: string, ...functionNames: string[]) {
    const [game, key] = createEvent(...functionNames);

    return readDeclarations(writeDocument(1, source, game, key), 1, game.rows);
}

async function openGame(file: File) {
    const engine = connect();
    const fileId = await engine.open(file.name, file);

    return { engine, fileId, rows: readRows(await engine.list(fileId)) };
}

test.each(Object.entries(games))('every document of the %s game declares its row, functions and global variables at their names', async (_, file) => {
    const { engine, fileId, rows } = await openGame(file);
    // the code of a native game isn't in the file
    expect(rows.some(({ flags }) => hasModifier(flags, 'document'))).toBe(file !== games.native);

    for (const [index, row] of rows.entries()) {
        if (!hasModifier(row.flags, 'document')) {
            continue;
        }

        const shown = rows.filter((_, shownIndex) => findDocumentRow(rows, shownIndex) === index);
        const declarations = readDeclarations(await engine.read(fileId, row.key, 'gml'), fileId, rows);

        // sorts the names because the rows of the variables aren't always in the order of the text
        expect(declarations.map(([name]) => name).sort()).toEqual(shown.map(({ name }) => name).sort());
        for (const [name, before, text] of declarations) {
            // only the text of a function or a variable has the row's name
            const [prefix, shownName] = name.startsWith('global.') ? ['global.', name.slice(7)] : ['function ', name];
            expect([name, before.trimStart().endsWith(prefix), text]).toEqual(text === '' ? [row.name, false, ''] : [name, true, shownName]);
        }
    }
});

test('gamemaker engine writes the GML of an event, an empty event and a timeline moment', async () => {
    const { engine, fileId, rows } = await openGame(games.studio2);
    const read = async (name: string) => (await engine.read(fileId, rows.find(row => row.name === name)!.key, 'gml')).text;

    expect(await read('Alarm 0')).toBe('steps = 0;\n');
    expect(await read('Destroy')).toBe('\n');
    expect(await read('Moment 30')).toBe('steps = 30;\nscript_execute(scr_damage, id, 0);\n');
});

test.each([
    ['studio1', `"a\nb'" + '"' + "\\"`],
    ['studio20', String.raw`"a\r\nb'\"\\"`],
    ['studio2', String.raw`"a\r\nb'\"\\"`],
] as const)('document of the %s game has each line end of a string as the page needs it, beside quotes and a backslash', async (name, literal) => {
    const bytes = Buffer.from(await games[name].bytes());
    // replaces a string with a string of the same length
    bytes.write(`a\r\nb'"\\`, bytes.indexOf('welcome\0'));
    const { engine, fileId, rows } = await openGame(new File([bytes], 'strings.win'));

    const document = await engine.read(fileId, rows.find(row => row.name === 'Creation Code')!.key, 'gml');

    expect(document.text).toBe(`global.lives_left = 3;\nscr_announce(${literal}, global.lives_left);\n`);
    // has the event's own token, the variable, the link of `scr_announce` and the variable again
    expect(readTokens(document).map(({ start }) => start)).toEqual([
        0,
        document.text.indexOf('lives_left'),
        document.text.indexOf('scr_announce'),
        document.text.lastIndexOf('lives_left'),
    ]);
});

test('writeDocument declares a function at the name that a variable, a static or a struct member gives it', () => {
    const source = `
static area = function() {};
self.scale = function(arg0) {};
other.list[0].draw = function() {};
handlers = { hit: function() {}, miss: function() {} };
function Shape(arg0) : Base(arg0) constructor {}
`;

    expect(declare(source, 'area', 'scale', 'draw', 'hit', 'miss', 'Shape')).toEqual([
        ['Create', '', ''],
        ['area', 'static ', 'area'],
        ['scale', 'self.', 'scale'],
        ['draw', 'other.list[0].', 'draw'],
        ['hit', 'handlers = { ', 'hit'],
        ['miss', 'handlers = { hit: function() {}, ', 'miss'],
        ['Shape', 'function ', 'Shape'],
    ]);
});

test("writeDocument declares a function at the start of the text when the text doesn't declare the name", () => {
    const source = `
say("function hit()", $"function miss() {function draw() {}}"); // function area()
if (scale == function() {}) {}
size = big ? size : function() {};
list[0] = function() {};
hit(function() {});
`;

    expect(declare(source, 'hit', 'miss', 'draw', 'area', 'scale', 'size')).toEqual([
        ['Create', '', ''],
        ['hit', '', ''],
        ['miss', '', ''],
        ['area', '', ''],
        ['scale', '', ''],
        ['size', '', ''],
        ['draw', 'say("function hit()", $"function miss() {function ', 'draw'],
    ]);
});

test('writeDocument declares functions of the same name in the order of the text, first at a function with a name', () => {
    const source = 'draw = function() {};\nfunction draw(arg0) {}\nfunction draw(arg0, arg1) {}\n';

    expect(declare(source, 'draw', 'draw')).toEqual([['Create', '', ''], ['draw', 'function ', 'draw'], ['draw', 'function ', 'draw']]);
    expect(declare(source, 'draw', 'draw', 'draw', 'draw').map(([, before]) => before)).toEqual(['', '', '', 'function ', 'function ']);
});

test("writeDocument leaves out the functions inside a function without a name, which don't have a row", () => {
    const source = `
on_hit = function(arg0 = {}, arg1 = "}", arg2 = $"{arg1}(")
{
    draw = function() {};
    function react() { if (hp) {} }
    function hide() {}
};
handlers = { hit: function() { function react() {} } };
function react(arg0) {}
function open() { function draw() {} }
`;

    expect(declare(source, 'react', 'open', 'draw', 'hide')).toEqual([
        ['Create', '', ''],
        ['hide', '', ''],
        ['react', 'function ', 'react'],
        ['open', 'function ', 'open'],
        ['draw', 'function open() { function ', 'draw'],
    ]);
    const tokens = readTokens(writeDocument(1, source, ...createEvent('react')));

    expect(tokens.findLast(({ kind }) => kind === 'function')!.start).toBe(source.lastIndexOf('react'));
});

test('writeDocument declares a function after an unclosed function without a name at the start of the text', () => {
    expect(declare('on_hit = function() { function hit() {', 'hit')).toEqual([['Create', '', ''], ['hit', '', '']]);
});

test('writeDocument declares a function whose name starts the text after the tokens at the start', () => {
    expect(declare('draw = function() {};\n', 'draw', 'hit')).toEqual([['Create', '', ''], ['hit', '', ''], ['draw', '', 'draw']]);
});

test('writeDocument writes the line ends of strings and of the text as the page needs them', () => {
    const [game, key] = createEvent('hit');
    const document = writeDocument(1, 'say("a\r\nb\rc\nfunction hit()")\r\nfunction hit()', { ...game, hasEscapes: false }, key);

    expect(document.text).toBe('say("a\nb\nc\nfunction hit()")\nfunction hit()\n');
    expect(readTokens(document).map(({ start }) => start)).toEqual([0, 37]);
});

test('writeDocument reads the strings of GameMaker: Studio 1 without escapes', () => {
    const [game, key] = createEvent('hit');
    const source = `path = "C:\\"; say('function hit()');\nfunction hit()\n`;

    expect(readTokens(writeDocument(1, source, { ...game, hasEscapes: false }, key)).at(-1)!.start).toBe(source.lastIndexOf('hit'));
});

test("writeDocument declares a global variable at the start of the text when the text doesn't set it", () => {
    const game = createGame({ objects: { obj_player: { Create: [] } }, variables: { lives: ['gml_Object_obj_player_Create_0'] } });

    const document = writeDocument(1, 'show(global.lives);', game, findPath(game.rows, 'obj_player Create').key);

    expect(readDeclarations(document, 1, game.rows)).toEqual([['Create', '', ''], ['global.lives', '', '']]);
    expect(readTokens(document).at(-1)!.start).toBe(12);
});

test('writeDocument declares a global variable and the function that it gets at the same place', () => {
    const variables = { hit: ['gml_Object_obj_player_Create_0'] };
    const game = createGame({ objects: { obj_player: { Create: ['hit'] } }, variables });

    const document = writeDocument(1, 'global.hit = function() {}; global.hit();', game, findPath(game.rows, 'obj_player Create').key);

    expect(readDeclarations(document, 1, game.rows)).toEqual([['Create', '', ''], ['global.hit', 'global.', ''], ['hit', 'global.', 'hit']]);
    expect(readTokens(document).at(-1)).toMatchObject({ start: 35, kind: 'variable', flags: 0 });
});

for (const { place, source, name, expected } of [
    { place: 'a function', source: 'x = 1;\nfunction hit(arg0, arg1)\n{\n}', name: 'hit', expected: 'function hit(arg0, arg1)' },
    {
        place: 'a constructor that inherits from another one',
        source: 'function Button(arg0) : Shape(arg0, {}) constructor\n{\n}',
        name: 'Button',
        expected: 'function Button(arg0) : Shape(arg0, {}) constructor',
    },
    { place: 'a function that a variable gets', source: 'static area = function()\n{\n};', name: 'area', expected: 'area = function()' },
    {
        place: 'a function in a struct',
        source: 'loot = \n{\n    drop: function(arg0)\n    {\n    }\n};',
        name: 'drop',
        expected: 'drop: function(arg0)',
    },
    { place: 'a function whose name the text has only in a string', source: 'say("function hit()");', name: 'hit', expected: undefined },
]) {
    test(`findDeclaration returns the text before the code of ${place}`, () => {
        const [{ rows, codes }, key] = createEvent(name);

        expect(findDeclaration(source, true, codes.get(key)!.functions, findPath(rows, name))).toBe(expected!);
    });
}
