import { findRow } from '#contract/checking';
import { type Document, formatTarget, readTokens, type Token } from '#contract/document';
import type { Engine } from '#contract/engine';
import { EngineError } from '#contract/reply';
import { defaultMemberOrder, findDocumentRow, type MemberOrder, readRows, type Row } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { listMemberOrders, type TypeMembers } from '../shared/testing';
import { createDotnetHandlers } from './handlers';
import { compileAssembly, findMetadataStream, loadTestRuntime, patchBytes, readFixture, useDotnetEngine } from './testing';

const connect = useDotnetEngine();
await loadTestRuntime();

interface OpenAssembly {
    fileId: number;
    rows: Row[];
    keyOf(path: string): number;
    targetOf(path: string): string;
    read(path: string): Promise<Document>;
}

async function openAssembly(engine: Engine, name: string): Promise<OpenAssembly> {
    const file = await readFixture(name);
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    const keyOf = (path: string) => findRow(rows, path, file.name).key;

    return {
        fileId,
        rows,
        keyOf,
        targetOf: path => formatTarget({ fileId, key: keyOf(path) }),
        read: path => engine.read(fileId, keyOf(path), 'csharp'),
    };
}

// finds the tokens whose text is the word, in the text's order
function findTokens(document: Document, word: string): Token[] {
    return readTokens(document).filter(({ start, length }) => document.text.slice(start, start + length) === word);
}

function isDeclaration(token: Token): boolean {
    return modifiersOf(token.flags).includes('declaration');
}

function findDeclaration(document: Document, target: string): Token | undefined {
    return readTokens(document).find(token => token.target === target && isDeclaration(token));
}

test('C# of Painter declares the type and each of its rows', async () => {
    const drawing = await openAssembly(connect(), 'Drawing.dll');
    const painter = await drawing.read('Drawing.Painter');
    const painterIndex = drawing.rows.findIndex(row => row.key === drawing.keyOf('Drawing.Painter'));
    const painterRows = drawing.rows.filter((row, index) => findDocumentRow(drawing.rows, index) === painterIndex && row.hiddenViews === 0);

    expect(painter.text).toContain('public class Painter\n');
    expect(painterRows.map(row => row.name)).toContain('Brush');
    const undeclared = painterRows
        .filter(row => !findDeclaration(painter, formatTarget({ fileId: drawing.fileId, key: row.key })))
        .map(row => row.name);

    expect(undeclared).toEqual([]);
});

test("C# of every type of both fixture files declares each of its rows that the view csharp doesn't hide", async () => {
    const engine = connect();
    const missing: string[] = [];
    for (const name of ['Drawing.dll', 'Shapes.dll']) {
        const { fileId, rows } = await openAssembly(engine, name);
        const documents = new Map<number, Document>();
        for (const [index, row] of rows.entries()) {
            const documentIndex = findDocumentRow(rows, index);
            if (documentIndex === undefined || row.hiddenViews & 1) {
                continue;
            }
            if (!documents.has(documentIndex)) {
                documents.set(documentIndex, await engine.read(fileId, rows[documentIndex].key, 'csharp'));
            }
            if (!findDeclaration(documents.get(documentIndex)!, formatTarget({ fileId, key: row.key }))) {
                missing.push(`${name} ${row.name}`);
            }
        }
    }

    expect(missing).toEqual([]);
});

// lists the members of each type of a file whose C# the engine writes, with `order` for the Symbols view
async function listOrders(engine: Engine, file: File, order = defaultMemberOrder): Promise<TypeMembers[]> {
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    const documentRows = rows.filter((row, index) => findDocumentRow(rows, index) === index && !(row.hiddenViews & 1));

    return listMemberOrders(rows, fileId, documentRows, key => engine.read(fileId, key, 'csharp'), order);
}

const methodsFirst: MemberOrder['groups'] = ['methods', 'fields', 'constructors', 'properties', 'events', 'nested types'];

test('C# of every type of both fixture files declares the members in the order of the Symbols view', async () => {
    const engine = connect();
    const orders = [...await listOrders(engine, await readFixture('Drawing.dll')), ...await listOrders(engine, await readFixture('Shapes.dll'))];

    expect(orders.map(order => order.type)).toContain('Painter');
    expect(orders.map(order => order.declared)).toEqual(orders.map(order => order.shown));
});

// a class with every kind of member and with names that need the Symbols view's rules for numbers, case, `_` and
// overloads
const mixedMembers = `
using System;
public interface ITool { void Use(); int Size { get; } }
public class Mixed : ITool, IDisposable
{
    public void Zoom() { }
    public void Item10() { }
    public void Item2() { }
    public void Item02(int count) { }
    public void Pick(string text) { }
    public void Pick(int count, int start) { }
    public void Pick(int count) { }
    public void Pick() { }
    public T Pick<T>(T item) => item;
    public static Mixed operator -(Mixed first, Mixed second) => first;
    public static Mixed operator +(Mixed first, Mixed second) => first;
    public static explicit operator int(Mixed mixed) => 0;
    void ITool.Use() { }
    void IDisposable.Dispose() { }
    ~Mixed() { Console.WriteLine(twin); }
    public Mixed(int size) { name2 = size; }
    public Mixed() { _name = 1; }
    static Mixed() { Same = Environment.ProcessorCount; }
    public event Action Moved { add { } remove { } }
    public event Action Closed { add { } remove { } }
    public int this[int index] => index;
    public int @class => 1;
    public int Width => 1;
    int ITool.Size => 1;
    public int Alpha => 1;
    public int twin;
    public int Twin;
    public static int Same;
    public static int same;
    public int name2;
    public int _name;
    public int name10;
    public enum Mode { Slow, Fast, Off }
    public class Inner { public void Run() { } public Inner(int speed) { Speed = speed; } public int Speed; public int Age; }
}
`;

test('C# of a class with every kind of member sorts them by kind and by name, and the members of its nested types', async () => {
    const orders = await listOrders(connect(), await compileAssembly('Mixed', mixedMembers));
    const declaredOf = (type: string) => orders.find(order => order.type === type)?.declared;

    expect(declaredOf('Mixed')).toEqual([
        'Inner', 'Mode',
        '_name', 'name2', 'name10', 'Same', 'same', 'twin', 'Twin',
        '~Mixed()', 'Mixed()', 'Mixed()', 'Mixed(int)',
        '@class', 'Alpha', 'ITool.Size', 'this[int]', 'Width',
        'Closed', 'Moved',
        'explicit operator int(Mixed)', 'IDisposable.Dispose()', 'Item2()', 'Item02(int)', 'Item10()', 'ITool.Use()',
        'operator -(Mixed, Mixed)', 'operator +(Mixed, Mixed)', 'Pick()', 'Pick(int, int)', 'Pick(int)', 'Pick(string)', 'Pick<T>(T)', 'Zoom()',
    ]);
    expect(declaredOf('Inner')).toEqual(['Age', 'Speed', 'Inner(int)', 'Run()']);
    expect(declaredOf('Mode')).toEqual(['Slow', 'Fast', 'Off']);
    expect(orders.map(order => order.declared)).toEqual(orders.map(order => order.shown));
});

test("C# lists a type's methods before its fields after the order changes", async () => {
    const engine = connect();
    const file = await compileAssembly('Mixed', mixedMembers);
    const fileId = await engine.open(file.name, file);
    const { key } = findRow(readRows(await engine.list(fileId)), 'Mixed', file.name);
    const [csharp, il] = await Promise.all(['csharp', 'il'].map(view => engine.read(fileId, key, view)));
    const order: MemberOrder = { groups: methodsFirst, sort: 'name' };

    await engine.configure({ memberOrder: order });

    const { text } = await engine.read(fileId, key, 'csharp');
    expect(text.indexOf(' Zoom()')).toBeLessThan(text.indexOf(' _name;'));
    const orders = await listOrders(engine, file, order);
    expect(orders.map(({ declared }) => declared)).toEqual(orders.map(({ shown }) => shown));
    expect(await engine.read(fileId, key, 'il')).toEqual(il);

    await engine.configure({ memberOrder: defaultMemberOrder });

    expect(await engine.read(fileId, key, 'csharp')).toEqual(csharp);
});

test('C# keeps the changed order after a configure without a member order', async () => {
    const engine = connect();
    const file = await compileAssembly('Mixed', mixedMembers);
    const order: MemberOrder = { groups: methodsFirst, sort: 'name' };
    // starts the worker first because a new worker only gets the values of the last `configure`
    await engine.open(file.name, file);
    await engine.configure({ memberOrder: order });

    await engine.configure({});

    const orders = await listOrders(engine, file, order);
    expect(orders.map(({ declared }) => declared)).toEqual(orders.map(({ shown }) => shown));
});

test("a changed order doesn't load the runtime, applies to the first file and ends with the handlers that got it", async () => {
    const file = await compileAssembly('Mixed', mixedMembers);
    const signal = new AbortController().signal;
    let loadCount = 0;
    const createHandlers = () => createDotnetHandlers(() => {
        loadCount++;

        return loadTestRuntime();
    });
    const readMixed = async (handlers: ReturnType<typeof createHandlers>) => {
        await handlers.open(1, file.name, file, signal);
        const { key } = findRow(readRows((await handlers.list(1, signal)).value!), 'Mixed', file.name);

        return (await handlers.read(1, key, 'csharp', signal)).value!.text;
    };

    const changed = createHandlers();
    await changed.configure!({ memberOrder: { groups: methodsFirst, sort: 'name' } }, signal);
    expect(loadCount).toBe(0);
    const methodsFirstText = await readMixed(changed);
    const defaultText = await readMixed(createHandlers());

    expect(methodsFirstText.indexOf(' Zoom()')).toBeLessThan(methodsFirstText.indexOf(' _name;'));
    expect(defaultText.indexOf(' _name;')).toBeLessThan(defaultText.indexOf(' Zoom()'));
});

test('C# of every type of both fixture files and of a class with every kind of member keeps the order of the rows in each group', async () => {
    const engine = connect();
    const files = [await readFixture('Drawing.dll'), await readFixture('Shapes.dll'), await compileAssembly('Mixed', mixedMembers)];

    for (const groups of [defaultMemberOrder.groups, methodsFirst]) {
        const order: MemberOrder = { groups, sort: 'file' };
        await engine.configure({ memberOrder: order });

        for (const file of files) {
            const orders = await listOrders(engine, file, order);

            expect(orders.length).toBeGreaterThan(0);
            expect(orders.map(({ declared }) => declared)).toEqual(orders.map(({ shown }) => shown));
        }
    }
});

test('C# of a record keeps the order of its rows when a property without a field is above one with a field', async () => {
    const engine = connect();
    const file = await compileAssembly('Record', `public record Card(int Suit) {
        public int Area => 1;
        private int Pin { get; set; }
        public int Number { get; set; }
        public int this[int index] => index;
        public static int Count { get; set; }
        public int Last => 1;
    }`);
    const order: MemberOrder = { groups: defaultMemberOrder.groups, sort: 'file' };
    await engine.configure({ memberOrder: order });

    const [card] = await listOrders(engine, file, order);

    expect(card.declared).toContain('Area');
    expect(card.declared).toEqual(card.shown);
});

test('C# of a static class puts its extension blocks first in every order and sorts the members inside a block', async () => {
    const engine = connect();
    const file = await compileAssembly('Blocks', `public static class Texts {
        public static int Count;
        public static void Clear() { }
        extension(string text) { public void Trim() { } public void Join() { } public int Words => 1; }
        extension(int number) { public void Halve() { } }
    }`);
    const fileId = await engine.open(file.name, file);
    const { key } = findRow(readRows(await engine.list(fileId)), 'Texts', file.name);
    const listNames = async () => (await engine.read(fileId, key, 'csharp')).text.match(/extension|Words|Join|Trim|Halve|Count|Clear/g);

    expect(await listNames()).toEqual(['extension', 'Words', 'Join', 'Trim', 'extension', 'Halve', 'Count', 'Clear']);

    await engine.configure({ memberOrder: { groups: methodsFirst, sort: 'name' } });

    expect(await listNames()).toEqual(['extension', 'Join', 'Trim', 'Words', 'extension', 'Halve', 'Clear', 'Count']);
});

test('C# sorts names with letters outside ASCII like the Symbols view', async () => {
    const names = [
        'Zone', 'État', 'etat2', 'état1', 'Über', 'Unter', 'Łata', 'Lufa', 'žába', 'Жук', 'ель',
        'Maß', 'Masa', 'Æon', 'Ago', 'Œa', 'Od', 'șa', 'sb', 'ạa', 'ab', 'ıa', 'ib',
    ];
    const text = `public class Letters { ${names.map(name => `public int ${name};`).join(' ')} }`;
    const [order] = await listOrders(connect(), await compileAssembly('Letters', text));

    expect(order.declared).toEqual([
        'ạa', 'ab', 'Æon', 'Ago', 'État', 'état1', 'etat2', 'ib', 'ıa', 'Łata', 'Lufa', 'Masa', 'Maß',
        'Od', 'Œa', 'șa', 'sb', 'Über', 'Unter', 'žába', 'Zone', 'ель', 'Жук',
    ]);
    expect(order.declared).toEqual(order.shown);
});

test('C# keeps the comment and the methods that the decompiler adds for a member at the place of the member', async () => {
    const assembly = await compileAssembly('Added', `
public interface IRun { void Go(); }
public class Added : IRun
{
    public void Zoom() { }
    void IRun.Go() { }
    public void Able() { }
    public int Zone => 1;
    public int this[int index] { get => index; set { } }
    public int Area => 1;
}`);
    const bytes = await assembly.bytes();
    const encode = (text: string) => [...new TextEncoder().encode(text)];
    // makes the indexer a property that C# doesn't have syntax for and the explicit implementation a plain method
    patchBytes(bytes, [4, ...encode('Item')], [4, ...encode('Else')], findMetadataStream(bytes, '#Blob'));
    patchBytes(bytes, encode('IRun.'), encode('Runs_'), findMetadataStream(bytes, '#Strings'));

    const engine = connect();
    const file = new File([bytes], assembly.name);
    const fileId = await engine.open(file.name, file);
    const { text } = await engine.read(fileId, findRow(readRows(await engine.list(fileId)), 'Added', file.name).key, 'csharp');

    expect([...text.matchAll(/^\t(?:public |private )?(?:virtual )?(?:int|void) ([\w.]+)/gm)].map(match => match[1])).toEqual([
        'Area', 'get_Item', 'set_Item', 'Zone', 'Able', 'Runs_Go', 'IRun.Go', 'Zoom',
    ]);
    expect(text).toMatch(/parameterized property 'Item'\.\n\tpublic int get_Item/);
});

test("C# of Painter declares no row that the view csharp hides, like the field of the event Painted", async () => {
    const drawing = await openAssembly(connect(), 'Drawing.dll');
    const painter = await drawing.read('Drawing.Painter');
    const hiddenTargets = drawing.rows.filter(row => row.hiddenViews & 1).map(row => formatTarget({ fileId: drawing.fileId, key: row.key }));

    expect(hiddenTargets.length).toBeGreaterThan(0);
    expect(readTokens(painter).filter(token => isDeclaration(token) && hiddenTargets.includes(token.target ?? ''))).toEqual([]);
});

test('C# declares operators at their operator keyword and an indexer at its this keyword', async () => {
    const engine = connect();
    const shapes = await openAssembly(engine, 'Shapes.dll');
    const drawing = await openAssembly(engine, 'Drawing.dll');
    const point = await shapes.read('Shapes.Point');
    const canvas = await drawing.read('Drawing.Canvas');
    const textOf = (document: Document, token: Token | undefined) => token && document.text.slice(token.start, token.start + token.length);

    expect(textOf(point, findDeclaration(point, shapes.targetOf('Shapes.Point.operator +(Point, Point)')))).toBe('operator');
    expect(findDeclaration(point, shapes.targetOf('Shapes.Point.implicit operator Point(int)'))).toMatchObject({ kind: 'operator' });
    expect(textOf(canvas, findDeclaration(canvas, drawing.targetOf('Drawing.Canvas.this[int]')))).toBe('this');
});

test('C# declares parameters, locals and local functions with their declarations in the locals', async () => {
    const painter = await (await openAssembly(connect(), 'Drawing.dll')).read('Drawing.Painter');
    const localOf = (word: string) => painter.locals[Number(findTokens(painter, word)[0].target!.slice(2))];
    const localTargets = new Set(readTokens(painter).flatMap(token => (token.target?.startsWith('L:') ? [token.target] : [])));

    expect(['values', 'num', 'Add', 'factor'].map(localOf)).toEqual(['int[] values', 'int num', 'int Add(int total, int num2)', 'int factor']);
    expect(isDeclaration(findTokens(painter, 'values')[0])).toBe(true);
    expect([...localTargets].filter(target => !findDeclaration(painter, target))).toEqual([]);
});

test("C# points a call of Shape.Area at its symbol outside the open files while Shapes.dll isn't open", async () => {
    const painter = await (await openAssembly(connect(), 'Drawing.dll')).read('Drawing.Painter');

    expect(findTokens(painter, 'Area')).toMatchObject([{ kind: 'method', target: '|Shapes|M:Shapes.Shape.Area' }]);
    expect(findTokens(painter, 'Shape')[0]).toMatchObject({ kind: 'class', target: '|Shapes|T:Shapes.Shape' });
});

test('C# points a call of Shape.Area at its row once Shapes.dll is open', async () => {
    const engine = connect();
    const shapes = await openAssembly(engine, 'Shapes.dll');
    const painter = await (await openAssembly(engine, 'Drawing.dll')).read('Drawing.Painter');

    expect(findTokens(painter, 'Area')).toMatchObject([{ kind: 'method', target: shapes.targetOf('Shapes.Shape.Area()') }]);
});

const boxText = 'namespace Lib { public static class Box<T> { public static void Put(T value) { } } }';
const userText = 'public class User { public void Run() { Lib.Box<int>.Put(1); Lib.Box<string>.Put(""); } }';

// compiles Box<T> into the library and reads the C# of User, which uses Box<int> and Box<string>, while the library
// isn't open
async function readUser(engine: Engine, library: string): Promise<{ user: Document; library: File }> {
    const libraryFile = await compileAssembly(library, boxText);
    const userFile = await compileAssembly(`${library}User`, userText, [library]);
    const fileId = await engine.open(userFile.name, userFile);
    const key = findRow(readRows(await engine.list(fileId)), 'User', userFile.name).key;

    return { user: await engine.read(fileId, key, 'csharp'), library: libraryFile };
}

test('C# points the uses of a generic outside type with 2 type arguments at 1 target that resolves once the type opens', async () => {
    const engine = connect();
    const { user, library } = await readUser(engine, 'Generic');
    const targets = [...new Set(findTokens(user, 'Put').map(token => token.target))];

    expect(targets).toEqual(['|Generic|M:Lib.Box`1.Put(`0)']);

    const libraryId = await engine.open(library.name, library);
    const put = findRow(readRows(await engine.list(libraryId)), 'Lib.Box<T>.Put(T)', library.name).key;

    expect(await engine.resolve(targets[0]!)).toBe(formatTarget({ fileId: libraryId, key: put }));
});

test("C# doesn't point at the symbols of an outside assembly whose name has the target's separator |", async () => {
    const { user } = await readUser(connect(), 'Pipe|Name');

    expect(findTokens(user, 'Put').map(token => token.target)).toEqual([null, null]);
    expect(findTokens(user, 'Box').map(token => token.target)).toEqual([null, null]);
});

test("C# of a type that passes [first, second] as a span shows both elements while System.Runtime isn't open", async () => {
    const engine = connect();
    const text = `public static class Words {
        public static int Count(System.ReadOnlySpan<string> words) { return words.Length; }
        public static int CountBoth(string first, string second) { return Count([first, second]); }
    }`;
    const file = await compileAssembly('Spans', text);
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    // checks that the file doesn't declare the inline array type itself, because the decompiler could read it then
    expect(rows.filter(row => row.name.includes('InlineArray2'))).toEqual([]);

    const words = await engine.read(fileId, findRow(rows, 'Words', file.name).key, 'csharp');
    const method = words.text.slice(words.text.indexOf('int CountBoth(string first, string second)'));

    expect(method).toMatch(/= first;[^]*= second;[^]*Count\(/);
});

test('dotnet engine refuses to read a document row in a view that hides it and reads it in the view il', async () => {
    const engine = connect();
    const file = await compileAssembly('Hidden', 'public static class Table { public static int[] Data = { 1, 2, 3, 4, 5, 6, 7, 8 }; }');
    const fileId = await engine.open(file.name, file);
    const details = readRows(await engine.list(fileId)).find(row => row.name === '<PrivateImplementationDetails>')!;

    expect(details.hiddenViews).toBe(1);
    await expect(engine.read(fileId, details.key, 'csharp')).rejects.toThrow("is hidden in the view csharp");
    expect((await engine.read(fileId, details.key, 'il')).text).toContain('<PrivateImplementationDetails>');
});

test("dotnet engine refuses to read a missing key, a row without its own document, a view that it doesn't have and a closed file", async () => {
    const engine = connect();
    const drawing = await openAssembly(engine, 'Drawing.dll');
    const painter = drawing.keyOf('Drawing.Painter');
    const refusals = [
        engine.read(drawing.fileId, 0x02ffffff, 'csharp'),
        engine.read(drawing.fileId, drawing.keyOf('Drawing.Painter.Paint(Shape)'), 'csharp'),
        engine.read(drawing.fileId, drawing.keyOf('Drawing.Painter.Brush'), 'csharp'),
        engine.read(drawing.fileId, drawing.keyOf('Drawing'), 'csharp'),
        engine.read(drawing.fileId, painter, 'vb'),
    ];
    for (const refusal of refusals) {
        await expect(refusal).rejects.toBeInstanceOf(EngineError);
    }

    await engine.close(drawing.fileId);
    await expect(engine.read(drawing.fileId, painter, 'csharp')).rejects.toBeInstanceOf(EngineError);
});
