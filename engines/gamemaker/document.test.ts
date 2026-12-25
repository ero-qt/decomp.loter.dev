import { type Document, formatTarget, readTokens } from '#contract/document';
import { findDocumentRow, readRows, type Row } from '#contract/rows';
import { flagsOf, hasModifier, modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { writeDocument } from './document';
import { games } from './fixture';
import { useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

// makes the row of an event with the rows of the functions that it declares
function makeRows(...functionNames: string[]): [row: Row, functions: Row[]] {
    const [row, ...functions] = ['Create', ...functionNames].map((name, key): Row => ({
        kind: key === 0 ? 'event' : 'function',
        flags: key === 0 ? flagsOf('', 'document') : 0,
        parent: key === 0 ? -1 : 0,
        key,
        name,
        detail: '',
        hiddenViews: 0,
    }));

    return [row, functions];
}

// reads each token as the name of the row that it declares, the text's line up to the token and the token's text
function readDeclarations({ text, ...document }: Document, fileId: number, rows: Row[]): [name: string, before: string, text: string][] {
    return readTokens({ text, ...document }).map(({ start, length, kind, flags, target }) => {
        const row = rows.find(({ key }) => formatTarget({ fileId, key }) === target)!;
        expect([kind, modifiersOf(flags)]).toEqual([row.kind, ['declaration']]);

        return [row.name, text.slice(text.lastIndexOf('\n', start - 1) + 1, start), text.slice(start, start + length)];
    });
}

function declare(source: string, ...functionNames: string[]) {
    const [row, functions] = makeRows(...functionNames);

    return readDeclarations(writeDocument(1, source, true, row, functions), 1, [row, ...functions]);
}

async function openGame(file: File) {
    const engine = connect();
    const fileId = await engine.open(file.name, file);

    return { engine, fileId, rows: readRows(await engine.list(fileId)) };
}

test.each(Object.entries(games))('every document of the %s game declares its row and each function at its name', async (_, file) => {
    const { engine, fileId, rows } = await openGame(file);
    // the code of a native game isn't in the file
    expect(rows.some(({ flags }) => hasModifier(flags, 'document'))).toBe(file !== games.native);

    for (const [index, row] of rows.entries()) {
        if (!hasModifier(row.flags, 'document')) {
            continue;
        }

        const shown = rows.filter((_, shownIndex) => findDocumentRow(rows, shownIndex) === index);
        const declarations = readDeclarations(await engine.read(fileId, row.key, 'gml'), fileId, rows);

        expect(declarations.map(([name]) => name)).toEqual(shown.map(({ name }) => name));
        for (const [name, before, text] of declarations) {
            // only the text of a function has the row's name
            expect([name, before.trimStart(), text]).toEqual(text === '' ? [row.name, '', ''] : [name, 'function ', name]);
        }
    }
});

test('gamemaker engine writes the GML of an event, an empty event and a timeline moment', async () => {
    const { engine, fileId, rows } = await openGame(games.studio2);
    const read = async (name: string) => (await engine.read(fileId, rows.find(row => row.name === name)!.key, 'gml')).text;

    expect(await read('Alarm 0')).toBe('steps = 0;\n');
    expect(await read('Destroy')).toBe('\n');
    expect(await read('Moment 30')).toBe('steps = 30;\n');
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
    expect(readTokens(document)).toHaveLength(1);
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
    expect(readTokens(writeDocument(1, source, true, ...makeRows('react'))).at(-1)!.start).toBe(source.lastIndexOf('react'));
});

test('writeDocument declares a function after an unclosed function without a name at the start of the text', () => {
    expect(declare('on_hit = function() { function hit() {', 'hit')).toEqual([['Create', '', ''], ['hit', '', '']]);
});

test('writeDocument declares a function whose name starts the text after the tokens at the start', () => {
    expect(declare('draw = function() {};\n', 'draw', 'hit')).toEqual([['Create', '', ''], ['hit', '', ''], ['draw', '', 'draw']]);
});

test('writeDocument writes the line ends of strings and of the text as the page needs them', () => {
    const [row, functions] = makeRows('hit');
    const document = writeDocument(1, 'say("a\r\nb\rc\nfunction hit()")\r\nfunction hit()', false, row, functions);

    expect(document.text).toBe('say("a\nb\nc\nfunction hit()")\nfunction hit()\n');
    expect(readTokens(document).map(({ start }) => start)).toEqual([0, 37]);
});

test('writeDocument reads the strings of GameMaker: Studio 1 without escapes', () => {
    const [row, functions] = makeRows('hit');
    const source = `path = "C:\\"; say('function hit()');\nfunction hit()\n`;

    expect(readTokens(writeDocument(1, source, false, row, functions)).at(-1)!.start).toBe(source.lastIndexOf('hit'));
});
