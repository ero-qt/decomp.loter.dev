import { findRow } from '#contract/checking';
import { type Document, formatTarget, readTokens, type Token } from '#contract/document';
import type { Engine } from '#contract/engine';
import { EngineError } from '#contract/reply';
import { defaultMemberOrder, findDocumentRow, type MemberOrder, readRows, type Row } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { changeSettings, listMemberOrders, type TypeMembers } from '../shared/testing';
import { createDotnetHandlers } from './handlers';
import manifest from './manifest.json' with { type: 'json' };
import { compileAssembly, findMetadataStream, loadTestRuntime, patchBytes, readFixture, readReferences, useDotnetEngine } from './testing';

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

interface FileDocuments {
    fileId: number;
    rows: Row[];
    /** The key of each row with its own document -> the C# of the row's type. */
    documents: Map<number, Document>;
}

// reads the C# of every type of an open file that has its own document in the view csharp
async function readDocuments(engine: Engine, fileId: number): Promise<FileDocuments> {
    const rows = readRows(await engine.list(fileId));
    const documents = new Map<number, Document>();
    for (const [index, row] of rows.entries()) {
        if (findDocumentRow(rows, index) === index && !(row.hiddenViews & 1)) {
            documents.set(row.key, await engine.read(fileId, row.key, 'csharp'));
        }
    }

    return { fileId, rows, documents };
}

async function openDocuments(engine: Engine, file: File): Promise<FileDocuments> {
    return readDocuments(engine, await engine.open(file.name, file));
}

// lists the rows that the view csharp shows and whose C# doesn't declare them, and the rows that the view csharp hides
// although a line of the C# declares them
function listWrongRows({ fileId, rows, documents }: FileDocuments) {
    const rowsByTarget = new Map(rows.map(row => [formatTarget({ fileId, key: row.key }), row]));

    const undeclared = rows.filter((row, index) => {
        const documentIndex = findDocumentRow(rows, index);

        return documentIndex !== undefined
            && !(row.hiddenViews & 1)
            && !findDeclaration(documents.get(rows[documentIndex].key)!, formatTarget({ fileId, key: row.key }));
    });
    // finds the declarations by their accessibility because a hidden row's token doesn't have the declaration modifier
    const hidden = [...documents.values()].flatMap(document => readTokens(document).flatMap(({ target, start, length }) => {
        const row = rowsByTarget.get(target ?? '');
        const before = document.text.slice(document.text.lastIndexOf('\n', start) + 1, start);
        const isDeclared = /^\t*(?:public|private|protected|internal) (?:[^=(:]|::)*$/.test(before)
            && /^(?:[;(<\n]| [=:{])/.test(document.text.slice(start + length));

        return row && isDeclared && row.hiddenViews & 1 ? [row] : [];
    }));

    return { undeclared: undeclared.map(row => row.name), hidden: hidden.map(row => row.name) };
}

test("C# of every type of both fixture files declares each of its rows that the view csharp doesn't hide", async () => {
    const engine = connect();
    for (const name of ['Drawing.dll', 'Shapes.dll']) {
        const { undeclared } = listWrongRows(await openDocuments(engine, await readFixture(name)));
        expect(undeclared).toEqual([]);
    }
});

// lists the members of each type of a file whose C# the engine writes, with `order` for the Symbols view
async function listOrders({ fileId, rows, documents }: FileDocuments, order = defaultMemberOrder): Promise<TypeMembers[]> {
    return listMemberOrders(rows, fileId, rows.filter(row => documents.has(row.key)), async key => documents.get(key)!, order);
}

function openFiles(engine: Engine, files: File[]): Promise<number[]> {
    return Promise.all(files.map(file => engine.open(file.name, file)));
}

// checks that the C# of a file declares exactly the rows that the view csharp shows, in their order, apart from the
// names in `hidden`, and puts the label into the text of a failure
async function expectDeclaredRows(fileDocuments: FileDocuments, label: string, hidden: string[] = []) {
    const orders = await listOrders(fileDocuments);

    expect([label, listWrongRows(fileDocuments)]).toEqual([label, { undeclared: [], hidden }]);
    expect([label, orders.map(({ declared }) => declared)]).toEqual([label, orders.map(({ shown }) => shown)]);
}

const methodsFirst: MemberOrder['groups'] = ['methods', 'fields', 'constructors', 'properties', 'events', 'nested types'];

test('C# of every type of both fixture files declares the members in the order of the Symbols view', async () => {
    const engine = connect();
    const orders = [
        ...await listOrders(await openDocuments(engine, await readFixture('Drawing.dll'))),
        ...await listOrders(await openDocuments(engine, await readFixture('Shapes.dll'))),
    ];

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
    const orders = await listOrders(await openDocuments(connect(), await compileAssembly('Mixed', mixedMembers)));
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
    const orders = await listOrders(await openDocuments(engine, file), order);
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

    const orders = await listOrders(await openDocuments(engine, file), order);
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
            const orders = await listOrders(await openDocuments(engine, file), order);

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

    const [card] = await listOrders(await openDocuments(engine, file), order);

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
    const [order] = await listOrders(await openDocuments(connect(), await compileAssembly('Letters', text)));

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

// members with the kinds of code that the compiler writes types and methods for
const generatedMembers = `
    private int _count;
    public async Task<int> WaitAsync() { await Task.Yield(); return _count; }
    public IEnumerable<int> Steps() { yield return _count; }
    public Func<int, int> Double() => value => value * 2;
    public Func<int, int> Add(int added) => value => value + added;
    public Func<int> Read() => () => _count;
    public async Task<int> AddAsync(int added) { Func<int> add = () => _count + added; await Task.Yield(); return add() + added; }
    public IEnumerable<int> AddSteps(int added) { Func<int> add = () => _count + added; yield return add(); yield return added; }
    public override async Task<int> RunAsync() { await Task.Yield(); return await base.RunAsync(); }
    public override IEnumerable<int> Run() { foreach (int value in base.Run()) yield return value; }
    public Func<Task<int>> Later() => async () => { await Task.Yield(); return 1; };
`;
const generatedText = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
public class Base { public virtual Task<int> RunAsync() => null; public virtual IEnumerable<int> Run() => null; }
public class Plain : Base {${generatedMembers}}
public class Generic<T> : Base {${generatedMembers} public Func<T> Give(T item) => () => item; }
public class Local : Base
{${generatedMembers}
    public int Sum(int first)
    {
        return AddFirst(1) + AddBoth(2, 3);
        int AddFirst(int value) => value + first;
        static int AddBoth(int left, int right) => left + right;
    }
    public async Task<int> SumAsync(int first)
    {
        await Task.Yield();
        return AddFirst(1);
        int AddFirst(int value) => value * first + value;
    }
    public Task<int> WaitLocalAsync(int first)
    {
        return AddAsync(1);
        async Task<int> AddAsync(int value) { await Task.Yield(); return value + first; }
    }
    public IEnumerable<int> LocalSteps(int first)
    {
        return Count();
        IEnumerable<int> Count() { yield return first; }
    }
    public Func<Task<int>> SumLater(int first)
    {
        return async () => { await Task.Yield(); return AddFirst(1) + _count; };
        int AddFirst(int value) => value + first;
    }
    public Func<IEnumerable<int>> StepsLater(int first)
    {
        return () =>
        {
            return Count(1);
            IEnumerable<int> Count(int value) { yield return value + first; }
        };
    }
    public async Task<int> SumTwiceAsync(int first)
    {
        await Task.Yield();
        Func<int, int> add = AddTwice;
        return add(first);
        static int AddTwice(int value) => AddOnce(AddOnce(value));
        static int AddOnce(int value) => value + ReadCount();
        [DllImport("native")] static extern int ReadCount();
    }
    public async Task<List<int>> AddAllAsync(List<int> items)
    {
        await Task.Yield();
        return items.ConvertAll(item => AddOne(item));
        static int AddOne(int value) => value + 1;
    }
    public async Task<int> AddNestedAsync(int added)
    {
        Func<int, Func<int>> add = value => () => value + added;
        await Task.Yield();
        return add(1)();
    }
    public async Task<int> WaitNestedAsync(int first)
    {
        return await AddAsync(first);
        async Task<int> AddAsync(int value)
        {
            await Task.Yield();
            return AddAll(value) + first;
            int AddAll(int last) => last + first + value;
        }
    }
    public Task<int> WaitBoth(int first)
    {
        Func<int> read = () => first;
        return AddAsync(read());
        async Task<int> AddAsync(int value) { await Task.Yield(); return value + first; }
    }
}
public class Lambdas
{
    public Lambdas(int first)
    {
        Func<Task<int>> add = async () => { await Task.Yield(); return AddFirst(1); };
        add();
        int AddFirst(int value) => value + first;
    }
    public Func<Task<int>> WaitLater(int first)
    {
        return () => WaitAsync(first);
        static async Task<int> WaitAsync(int value) { await Task.Yield(); return value; }
    }
    public Func<Task<int>> AddLater() => async () =>
    {
        await Task.Yield();
        return AddOne(1);
        static int AddOne(int value) => value + 1;
    };
    public IEnumerable<Func<int>> ListLater(int count)
    {
        for (int index = 0; index < count; index++)
        {
            int copy = index;
            yield return () => copy + count;
        }
    }
}
public class Constant
{
    public async Task<int> ReadAsync() { await Task.Yield(); return ReadOne(); static int ReadOne() => 1; }
}
public class Recursive
{
    public async Task<int> WaitAsync(int first)
    {
        return await WaitFirst(first);
        async Task<int> WaitFirst(int value) { await Task.Yield(); return await WaitSecond(value); }
        async Task<int> WaitSecond(int value) { await Task.Yield(); return value > first ? await WaitFirst(value) : first; }
    }
}
public record Card(int Suit) { public Func<int> Read() => () => Suit; }
public class Items
{
    public Items Where(Func<int, bool> filter) => this;
    public Items Select(Func<int, int> change) => this;
}
public class Small
{
    public int Limit;
    public int Cap(int value) { if (value > Limit) return Limit; return value; }
    public Items Find(Items items) => from item in items where item > 2 select item * 2;
}
public enum Mode { Off, Slow, Fast }`;
// compiles the text once for all tests because each compile takes seconds
const generatedFile = await compileAssembly('Generated', generatedText);
const generatedDebugFile = await compileAssembly('debug/Generated', generatedText, [], { isDebug: true });

const settings = manifest.settings.properties;
type SettingName = keyof typeof settings;

test.each<[string, SettingName, string, string, string]>([
    ["an async method's state machine when async methods are off", 'asyncAwait', 'Plain', 'await global::', 'private struct <WaitAsync>d__1 '],
    ["an iterator's class when enumerators are off", 'yieldReturn', 'Plain', 'yield return _count;', 'private sealed class <Steps>d__2 '],
    ["a lambda's class when anonymous methods are off", 'anonymousMethods', 'Plain', '(int value) => value * 2', 'private sealed class <>c\n'],
    ['method calls in place of a query when query expressions are off', 'queryExpressions', 'Small', 'from item in items', 'items.Where('],
    ['an if without braces when braces are off', 'alwaysUseBraces', 'Small', '(value > Limit)\n\t\t{', '(value > Limit)\n\t\t\treturn Limit;'],
    ['this. before members when it is always on', 'alwaysQualifyMemberReferences', 'Small', 'return Limit;', 'return this.Limit;'],
    ['the values of an enum that counts from 0 when they are always on', 'alwaysShowEnumMemberValues', 'Mode', '\tSlow,', '\tSlow = 1,'],
])('C# writes %s', async (_, name, path, defaultText, changedText) => {
    const engine = connect();
    const fileId = await engine.open(generatedFile.name, generatedFile);
    const { key } = findRow(readRows(await engine.list(fileId)), path, generatedFile.name);
    const readText = async () => (await engine.read(fileId, key, 'csharp')).text;
    const [csharp, il] = [await readText(), await engine.read(fileId, key, 'il')];
    expect(csharp).toContain(defaultText);
    expect(csharp).not.toContain(changedText);

    await engine.configure(changeSettings(settings, name));

    const changed = await readText();
    expect(changed).not.toContain(defaultText);
    expect(changed).toContain(changedText);
    expect(await engine.read(fileId, key, 'il')).toEqual(il);
});

const generatedSettings: SettingName[] = ['asyncAwait', 'yieldReturn', 'anonymousMethods'];

test.each([
    ...generatedSettings.map(name => [name, [name]] as const),
    ['every setting for generated types', generatedSettings] as const,
])('C# declares exactly the rows that the view csharp shows, in their order, when %s is off', async (name, names) => {
    const files = [
        await readFixture('Shapes.dll'),
        await readFixture('Drawing.dll'),
        generatedFile,
        generatedDebugFile,
    ];
    const engine = connect();
    // has a few hidden rows with the defaults too, like a record's `ToString`, because `System.Runtime.dll` isn't open
    const defaultHidden = new Map<number, string[]>();
    for (const file of files) {
        const fileDocuments = await openDocuments(engine, file);
        defaultHidden.set(fileDocuments.fileId, listWrongRows(fileDocuments).hidden);
    }
    await engine.configure(changeSettings(settings, ...names));

    for (const [fileId, hidden] of defaultHidden) {
        await expectDeclaredRows(await readDocuments(engine, fileId), name, hidden);
    }
}, 60000);

test('C# of an async iterator declares its state machine and the rows of its state machine when async methods are off', async () => {
    const engine = connect();
    const file = await compileAssembly('Stream', `
using System.Collections.Generic;
using System.Threading.Tasks;
public class Stream { public async IAsyncEnumerable<int> CountAsync() { await Task.Yield(); yield return 1; } }`);
    await engine.configure(changeSettings(settings, 'asyncAwait'));

    const fileDocuments = await openDocuments(engine, file);

    expect(listWrongRows(fileDocuments)).toEqual({ undeclared: [], hidden: [] });
    expect(fileDocuments.rows.filter(row => row.hiddenViews === 0).map(row => row.name)).toContain('<CountAsync>d__0');
});

test('C# and rows are the same as before a change once each setting has its default again', async () => {
    const engine = connect();
    const fileId = await engine.open(generatedFile.name, generatedFile);
    const listing = await engine.list(fileId);
    const { key } = findRow(readRows(listing), 'Plain', generatedFile.name);
    const document = await engine.read(fileId, key, 'csharp');

    for (const name of generatedSettings) {
        await engine.configure(changeSettings(settings, name));
        const changed = await engine.list(fileId);
        expect(readRows(changed).map(row => row.key)).toEqual(readRows(listing).map(row => row.key));
        expect(changed.values).not.toEqual(listing.values);
        expect(await engine.read(fileId, key, 'csharp')).not.toEqual(document);

        await engine.configure(changeSettings(settings));
        expect(await engine.list(fileId)).toEqual(listing);
        expect(await engine.read(fileId, key, 'csharp')).toEqual(document);
    }
});

test('C# of a method with runtime async only has the attribute for it while async methods are off', async () => {
    const engine = connect();
    const text = 'using System.Threading.Tasks; public class Waiter { public async Task WaitAsync() { await Task.Yield(); } }';
    const file = await compileAssembly('RuntimeAsync', text, [], { features: ['runtime-async=on'] });
    const fileId = await engine.open(file.name, file);
    const { key } = findRow(readRows(await engine.list(fileId)), 'Waiter', file.name);
    const attribute = '[MethodImpl(';
    const document = await engine.read(fileId, key, 'csharp');
    expect(document.text).not.toContain(attribute);

    await engine.configure(changeSettings(settings, 'asyncAwait'));
    expect((await engine.read(fileId, key, 'csharp')).text).toContain(attribute);

    await engine.configure(changeSettings(settings));
    expect(await engine.read(fileId, key, 'csharp')).toEqual(document);
});

// a class with a member for each version of C# from 2 up whose syntax the version added
const versionText = `
#nullable enable
using System;
using System.Collections.Generic;
using System.Threading.Tasks;
public class Versions
{
    public IEnumerable<int> Steps() { yield return 1; }
    public int Auto { get; set; }
    public dynamic Any() => 1;
    public async Task<int> WaitAsync() { await Task.Yield(); return 1; }
    public int Ready { get; }
    public int Sum(int first) { return Add(1); int Add(int value) => value + first; }
    public T? Read<T>() => default;
    private protected int Hidden() => 1;
    public void Clear<T>() where T : unmanaged { }
    public string? Name() => null;
    public int Size { get; init; }
    public record struct Point(int X);
    public required int Width;
    public void Look(ref readonly int value) { }
    public void Add(params ReadOnlySpan<int> values) { }
    public int Half { get => field / 2; set => field = value; }
}
public record Card(int Suit);`;
const versionFile = await compileAssembly('Versions', versionText);

// the version of C# -> the text that only the version and the versions after it write for `versionText`
const versionSyntax = new Map([
    ['C# 14', 'field / 2'],
    ['C# 13', 'params '],
    ['C# 12', 'ref readonly int value'],
    ['C# 11', 'required int Width'],
    ['C# 10', 'record struct Point'],
    ['C# 9', 'init;'],
    ['C# 8', 'string? Name()'],
    ['C# 7.3', 'where T : unmanaged'],
    ['C# 7.2', 'private protected int Hidden()'],
    ['C# 7.1', 'return default;'],
    ['C# 7', 'int Add(int value)'],
    ['C# 6', 'int Ready { get; }'],
    ['C# 5', 'await '],
    ['C# 4', 'public dynamic Any()'],
    ['C# 3', 'int Auto { get; set; }'],
    ['C# 2', 'yield return 1;'],
]);

// types with the features whose generated types and members an older version declares
const featureText = `
using System;
using System.Collections.Generic;
using System.Threading.Tasks;
public record Person(string Name, int Age);
public record struct Spot(int Left, int Top);
public class Sized(int size) { public int Read() => size; }
public class Feed
{
    private int _step;
    public async IAsyncEnumerable<int> CountAsync(int first) { await Task.Yield(); yield return first + _step; }
    public IAsyncEnumerable<int> CountLocalAsync(int first)
    {
        return CountAsync();
        async IAsyncEnumerable<int> CountAsync() { await Task.Yield(); yield return first; }
    }
}
public class Locals<T>
{
    private int _count;
    public int Total
    {
        get
        {
            return Add(1);
            int Add(int value) => value + _count;
        }
    }
    public event Action Changed
    {
        add
        {
            Run();
            void Run() => value();
        }
        remove { }
    }
    public int AddStatic(int first)
    {
        return Add(first, 1);
        static int Add(int left, int right) => left + right;
    }
    public int AddCaptured(int first)
    {
        return Add(1);
        int Add(int value) => value + first + _count;
    }
    public Func<int> AddScopes(int first)
    {
        if (first > 0)
        {
            int last = first * 2;
            first = AddBoth(1);
            int AddBoth(int value) => value + last + first;
        }
        return () => first;
    }
    public int AddRecursive(int first)
    {
        return Add(first);
        int Add(int value) => value > first ? value : Add(value + 1);
    }
    public int AddNested(int first)
    {
        return Add(1);
        int Add(int value)
        {
            return AddBoth(2);
            int AddBoth(int last) => last + value + first;
        }
    }
    public IEnumerable<int> Steps(int first)
    {
        yield return Add(1);
        yield return first;
        int Add(int value) => value + first;
    }
    public IEnumerable<int> LocalSteps(int first)
    {
        return Count();
        IEnumerable<int> Count() { yield return first; }
    }
    public Func<int, int> PassCaptured(int first)
    {
        return Add;
        int Add(int value) => value + first;
    }
    public Func<int, int> PassStatic()
    {
        return AddTwice;
        static int AddTwice(int value) => AddOnce(AddOnce(value));
        static int AddOnce(int value) => value + 1;
    }
    public Func<T, T> PassGeneric(T first)
    {
        return Pick;
        T Pick(T value) => value ?? first;
    }
    public Func<int> AddLater(int first)
    {
        return () => Add(1);
        int Add(int value) => value + first;
    }
}`;

const featureFile = await compileAssembly('Features', featureText);
const featureDebugFile = await compileAssembly('debug/Features', featureText, [], { isDebug: true });

// compiles a `dynamic` call on its own because the decompiler needs the types of .NET for it from C# 4 on, unlike for
// the types of `featureText`, which only need them from C# 8 on
const dynamicFile = await compileAssembly('Dynamic', 'public class Caller { public int Call(dynamic value) => value.Read(1) + value.Size; }');

// the .NET assemblies whose types the decompiler needs to write records, async iterators and `dynamic` calls without
// the compiler's members
const referenceFiles = await readReferences(['System.Runtime.dll', 'System.Linq.Expressions.dll', 'Microsoft.CSharp.dll']);

const versions = settings.languageVersion.enum;
const firstWithoutReferences = versions.indexOf('C# 7.3');

// only opens .NET for the versions that need it because its rows take seconds to list under each version
test.each([
    ['C# 8 and newer versions', versions.slice(0, firstWithoutReferences), [dynamicFile], referenceFiles],
    ['C# 7.3 and older versions', versions.slice(firstWithoutReferences), [], []],
])('C# of every type declares exactly the rows that the view csharp shows under %s', async (_, languageVersions, moreFiles, references) => {
    const engine = connect();
    const files = [await readFixture('Shapes.dll'), await readFixture('Drawing.dll'), generatedFile, featureFile, ...moreFiles];
    const fileIds = await openFiles(engine, files);
    await openFiles(engine, references);

    for (const languageVersion of languageVersions) {
        await engine.configure({ languageVersion });

        for (const fileId of fileIds) {
            await expectDeclaredRows(await readDocuments(engine, fileId), languageVersion);
        }
    }
}, 240000);

test('C# of a debug build declares exactly the rows that the view csharp shows under C# 6 and 4', async () => {
    const engine = connect();
    const fileIds = await openFiles(engine, [generatedDebugFile, featureDebugFile]);

    for (const languageVersion of ['C# 6', 'C# 4']) {
        await engine.configure({ languageVersion });

        for (const fileId of fileIds) {
            await expectDeclaredRows(await readDocuments(engine, fileId), languageVersion);
        }
    }
}, 60000);

// leaves C# 4 out for async methods because C# 4 doesn't have them
test.each<[SettingName, string[]]>([
    ['asyncAwait', ['C# 7.3', 'C# 6']],
    ['yieldReturn', ['C# 7.3', 'C# 6', 'C# 4']],
    ['anonymousMethods', ['C# 7.3', 'C# 6', 'C# 4']],
])('C# declares exactly the rows that the view csharp shows when %s is off under older versions', async (name, languageVersions) => {
    const engine = connect();
    const fileIds = await openFiles(engine, [generatedFile, featureFile]);

    for (const languageVersion of languageVersions) {
        await engine.configure({ languageVersion, [name]: false });

        for (const fileId of fileIds) {
            await expectDeclaredRows(await readDocuments(engine, fileId), languageVersion);
        }
    }
}, 120000);

// lists the members of a type that the view csharp shows, in the order of the file
function listShownMembers(rows: Row[], path: string, fileName: string): string[] {
    const type = rows.indexOf(findRow(rows, path, fileName));

    return rows.filter(row => row.parent === type && !(row.hiddenViews & 1)).map(row => row.name);
}

test.each([
    ['the call sites of a dynamic call', 'C# 3', 'C# 4', ['C# 2', 'C# 1'], dynamicFile, 'Caller.<>o__0', ['<>p__0', '<>p__1', '<>p__2', '<>p__3']],
    ['the state machine of an async iterator', 'C# 7.3', 'C# 8', [], featureFile, 'Feed.<CountAsync>d__1', [
        '<>1__state',
        '<>t__builder',
        '<>v__promiseOfValueOrEnd',
        '<>2__current',
        '<>w__disposeMode',
        '<>l__initialThreadId',
        'first',
        '<>3__first',
        '<>4__this',
        '<>u__1',
        '<CountAsync>d__1(int)',
        'MoveNext()',
        'SetStateMachine(IAsyncStateMachine)',
        'IAsyncEnumerable<int>.GetAsyncEnumerator(CancellationToken)',
        'IAsyncEnumerator<int>.MoveNextAsync()',
        'IValueTaskSource<bool>.GetResult(short)',
        'IValueTaskSource<bool>.GetStatus(short)',
        'IValueTaskSource<bool>.OnCompleted(Action<object>, object, short, ValueTaskSourceOnCompletedFlags)',
        'IValueTaskSource.GetResult(short)',
        'IValueTaskSource.GetStatus(short)',
        'IValueTaskSource.OnCompleted(Action<object>, object, short, ValueTaskSourceOnCompletedFlags)',
        'IAsyncDisposable.DisposeAsync()',
        'IAsyncEnumerator<int>.Current',
    ]],
])('C# only declares %s up to %s', async (_, olderVersion, newerVersion, oldestVersions, file, path, members) => {
    const engine = connect();
    const fileId = await engine.open(file.name, file);

    for (const languageVersion of [olderVersion, ...oldestVersions]) {
        await engine.configure({ languageVersion });
        const olderDocuments = await readDocuments(engine, fileId);
        await expectDeclaredRows(olderDocuments, languageVersion);
        expect(listShownMembers(olderDocuments.rows, path, file.name)).toEqual(members);
    }

    await engine.configure({ languageVersion: newerVersion });
    expect(listShownMembers(readRows(await engine.list(fileId)), path, file.name)).toEqual([]);
}, 60000);

test('C# of a record declares its Deconstruct method, which has a row in the view csharp', async () => {
    const fileDocuments = await openDocuments(connect(), generatedFile);

    expect(findRow(fileDocuments.rows, 'Card.Deconstruct(int)', generatedFile.name).hiddenViews).toBe(0);
    expect(listWrongRows(fileDocuments).undeclared).toEqual([]);
});

test('C# of a class declares the members with the CompilerGenerated attribute, which have rows in the view csharp', async () => {
    const file = await compileAssembly('Marked', `
using System.Runtime.CompilerServices;
public class Marked
{
    [CompilerGenerated] public int Size;
    [CompilerGenerated] public int Width { get; set; }
    [CompilerGenerated] public void Draw() { }
}`);
    const fileDocuments = await openDocuments(connect(), file);

    await expectDeclaredRows(fileDocuments, 'Latest');
    for (const path of ['Marked.Size', 'Marked.Width', 'Marked.Draw()']) {
        expect([path, findRow(fileDocuments.rows, path, file.name).hiddenViews]).toEqual([path, 0]);
    }
});

// opens the assembly of `versionText` and returns functions that read the C# of a type and everything that a version
// of C# can change
async function openVersions(engine: Engine) {
    const fileId = await engine.open(versionFile.name, versionFile);
    const rows = readRows(await engine.list(fileId));
    const keyOf = (path: string) => findRow(rows, path, versionFile.name).key;
    const read = async (path: string, view = 'csharp') => engine.read(fileId, keyOf(path), view);

    return {
        read,
        readIl: () => read('Versions', 'il'),
        readAll: async () => ({
            listing: await engine.list(fileId),
            document: await read('Versions'),
            hover: await engine.describe(formatTarget({ fileId, key: keyOf('Versions.Name()') }), 'csharp'),
        }),
    };
}

test('C# of a record is a class with an Equals method and a copy constructor under C# 8', async () => {
    const engine = connect();
    const { read } = await openVersions(engine);
    const copyConstructor = 'protected Card(Card original)';
    const { text } = await read('Card');
    expect(text).toContain('public record Card\n');
    expect(text).not.toContain(copyConstructor);

    await engine.configure({ languageVersion: 'C# 8' });

    const changed = (await read('Card')).text;
    expect(changed).toContain('public class Card');
    expect(changed).toContain('public virtual bool Equals(Card? other)');
    expect(changed).toContain(copyConstructor);
});

test('C# of every version in the settings only has the syntax that the version and the versions before it added', async () => {
    const engine = connect();
    const { read } = await openVersions(engine);

    for (const [index, languageVersion] of versions.entries()) {
        await engine.configure({ languageVersion });
        const { text } = await read('Versions');
        const written = versions.filter(version => versionSyntax.has(version) && text.includes(versionSyntax.get(version)!));

        expect([languageVersion, written]).toEqual([languageVersion, versions.slice(index).filter(version => versionSyntax.has(version))]);
    }
}, 60000);

test('async methods stay state machines under C# 4 while the option for async methods is on', async () => {
    const engine = connect();
    const { read } = await openVersions(engine);

    for (const [languageVersion, asyncAwait, hasAwait] of [
        ['C# 4', true, false],
        ['C# 5', true, true],
        ['C# 5', false, false],
        ['Latest', false, false],
        ['Latest', true, true],
    ]) {
        await engine.configure({ languageVersion, asyncAwait });
        const { text } = await read('Versions');

        expect([languageVersion, asyncAwait, text.includes('await ')]).toEqual([languageVersion, asyncAwait, hasAwait]);
        expect(text.includes('struct <WaitAsync>d__')).toBe(!hasAwait);
    }
}, 60000);

test("C#, rows, a hover and IL of a version don't depend on the version before it and are the same for Latest, C# 15 and C# 14", async () => {
    const engine = connect();
    const { readAll, readIl } = await openVersions(engine);
    const il = await readIl();
    const afterNewer = new Map<string, Awaited<ReturnType<typeof readAll>>>();
    for (const languageVersion of versions) {
        await engine.configure({ languageVersion });
        afterNewer.set(languageVersion, await readAll());
        expect(await readIl()).toEqual(il);
    }

    const latest = afterNewer.get('Latest')!;
    for (const languageVersion of ['C# 15', 'C# 14']) {
        expect([languageVersion, afterNewer.get(languageVersion)!]).toEqual([languageVersion, latest]);
    }

    const oldest = afterNewer.get('C# 1')!;
    expect(oldest.listing).not.toEqual(latest.listing);
    expect(oldest.document).not.toEqual(latest.document);
    expect(oldest.hover).not.toEqual(latest.hover);

    for (const languageVersion of versions.toReversed()) {
        await engine.configure({ languageVersion });
        expect([languageVersion, await readAll()]).toEqual([languageVersion, afterNewer.get(languageVersion)!]);
    }
}, 60000);

test.each<[SettingName, string, string, string, string]>([
    ['asyncAwait', 'C# 4', 'C# 5', 'Plain', 'struct <WaitAsync>d__1 '],
    ['yieldReturn', 'C# 1', 'C# 2', 'Plain', 'class <Steps>d__2 '],
    ['anonymousMethods', 'C# 1', 'C# 2', 'Plain', 'class <>c\n'],
    ['queryExpressions', 'C# 2', 'C# 3', 'Small', 'items.Where('],
])('%s only changes the C# and the rows of versions after %s', async (name, olderVersion, newerVersion, path, loweredText) => {
    const engine = connect();
    const fileId = await engine.open(generatedFile.name, generatedFile);
    const { key } = findRow(readRows(await engine.list(fileId)), path, generatedFile.name);
    const readWith = async (languageVersion: string, isOn: boolean) => {
        await engine.configure({ languageVersion, [name]: isOn });

        return { listing: await engine.list(fileId), document: await engine.read(fileId, key, 'csharp') };
    };

    const older = await readWith(olderVersion, true);
    expect(older.document.text).toContain(loweredText);
    expect(await readWith(olderVersion, false)).toEqual(older);

    // keeps the option off under the newer version although it didn't change anything under the older version
    expect((await readWith(newerVersion, false)).document.text).toContain(loweredText);
    expect((await readWith(newerVersion, true)).document.text).not.toContain(loweredText);
}, 60000);

test('code in C# 1 still follows the options for braces, this. and enum values', async () => {
    const engine = connect();
    const fileId = await engine.open(generatedFile.name, generatedFile);
    const rows = readRows(await engine.list(fileId));
    const readText = async (path: string) => (await engine.read(fileId, findRow(rows, path, generatedFile.name).key, 'csharp')).text;
    const changed = changeSettings(settings, 'alwaysUseBraces', 'alwaysQualifyMemberReferences', 'alwaysShowEnumMemberValues');

    await engine.configure({ ...changed, languageVersion: 'C# 1' });
    expect(await readText('Small')).toContain('(value > this.Limit)\n\t\t\treturn this.Limit;');
    expect(await readText('Mode')).toContain('\tSlow = 1,');

    await engine.configure({ ...changeSettings(settings), languageVersion: 'C# 1' });
    expect(await readText('Small')).toContain('(value > Limit)\n\t\t{\n\t\t\treturn Limit;');
    expect(await readText('Mode')).toContain('\tSlow,');
}, 60000);

test("a version that the engine doesn't know counts as Latest", async () => {
    const engine = connect();
    const { readAll } = await openVersions(engine);
    const latest = await readAll();

    await engine.configure({ languageVersion: 'C# 1' });
    expect(await readAll()).not.toEqual(latest);

    for (const languageVersion of ['C# 16', 'C# 7.4', 'C# 6.5', 'c# 8', '8', '']) {
        await engine.configure({ languageVersion });
        expect([languageVersion, await readAll()]).toEqual([languageVersion, latest]);
    }
}, 60000);

test("changed settings don't load the runtime, apply to the first file and end with the handlers that got them", async () => {
    const signal = new AbortController().signal;
    let loadCount = 0;
    const createHandlers = () => createDotnetHandlers(() => {
        loadCount++;

        return loadTestRuntime();
    });
    const readPlain = async (handlers: ReturnType<typeof createHandlers>) => {
        await handlers.open(1, generatedFile.name, generatedFile, signal);
        const { key } = findRow(readRows((await handlers.list(1, signal)).value!), 'Plain', generatedFile.name);

        return (await handlers.read(1, key, 'csharp', signal)).value!.text;
    };

    const changed = createHandlers();
    await changed.configure!(changeSettings(settings, 'yieldReturn'), signal);
    expect(loadCount).toBe(0);
    const changedText = await readPlain(changed);
    const defaultText = await readPlain(createHandlers());

    expect(changedText).toContain('class <Steps>d__2 ');
    expect(defaultText).toContain('yield return _count;');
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
