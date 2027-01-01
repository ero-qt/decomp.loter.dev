import { formatTarget } from '#contract/document';
import type { Engine } from '#contract/engine';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { compileAssembly, findMetadataStream, loadTestRuntime, patchBytes, readFixture, useDotnetEngine } from './testing';

const connect = useDotnetEngine();
await loadTestRuntime();

// tiny method header for 7 bytes of IL, ldarg.0, call with a MemberRef token, ret
const baseCallBody = [0x1e, 0x02, 0x28, undefined, undefined, undefined, 0x0a, 0x2a];

async function compileBytes(name: string, text: string, references: string[] = []): Promise<Uint8Array<ArrayBuffer>> {
    return (await compileAssembly(name, text, references)).bytes();
}

// points the name of a type without a namespace past the end of the #Strings heap, like some obfuscators write it
function damageTypeName(bytes: Uint8Array<ArrayBuffer>, typeName: string) {
    const strings = findMetadataStream(bytes, '#Strings');
    const heap = Buffer.from(bytes.subarray(strings.start, strings.end));
    const name = heap.indexOf(`\0${typeName}\0`) + 1;
    const nameIndex = [name & 0xff, (name >> 8) & 0xff];
    // an index into a heap of 64 KB or more has 4 bytes (ECMA-335 II.24.2.6)
    if (heap.length >= 0x10000) {
        nameIndex.push((name >> 16) & 0xff, name >> 24);
    }

    const noNamespace = nameIndex.map(() => 0);
    patchBytes(bytes, [...nameIndex, ...noNamespace], nameIndex.map(() => 0xff), findMetadataStream(bytes, '#~'));
}

// lists a file with the path of each row, like `Kept.Run()`
async function listPaths(engine: Engine, name: string, bytes: Uint8Array<ArrayBuffer>) {
    const listing = await engine.list(await engine.open(name, new File([bytes], name)));
    const rows = readRows(listing);
    const paths: string[] = [];
    for (const { name: rowName, parent } of rows) {
        paths.push(parent < 0 ? rowName : `${paths[parent]}.${rowName}`);
    }

    return { listing, rows, paths };
}

test("dotnet engine skips a constructor whose body it can't read and counts it in the note", async () => {
    const text = 'public class Broken { public int Value; } public static class Kept { public static void Run() { } }';
    const bytes = await compileBytes('BrokenBody', text);
    patchBytes(bytes, baseCallBody, [0x00]);

    const { listing, paths } = await listPaths(connect(), 'BrokenBody.dll', bytes);

    expect(paths.filter(path => /^(Broken|Kept)/.test(path))).toEqual(['Broken', 'Broken.Value', 'Kept', 'Kept.Run()']);
    expect(listing.note).toBe("1 symbol that the engine can't read not shown");
});

test.each([
    ['with async methods off', { asyncAwait: false }],
    ['in C# 6', { languageVersion: 'C# 6' }],
])("dotnet engine lists the same rows %s when it can't read the code that an async lambda calls", async (_, settings) => {
    const engine = connect();
    const bytes = await compileBytes('BrokenLocal', `
        using System;
        using System.Threading.Tasks;
        public class Waiter
        {
            public Func<Task<int>> Later() => async () => { await Task.Yield(); return ReadNumber(); static int ReadNumber() => 77777; };
        }
        public static class Kept { public static int Read() => 42; }`);
    // tiny method header for 6 bytes of IL, ldc.i4 77777, ret
    patchBytes(bytes, [0x1a, 0x20, 0xd1, 0x2f, 0x01, 0x00, 0x2a], [0x00]);
    const { listing, paths } = await listPaths(engine, 'BrokenLocal.dll', bytes);

    await engine.configure(settings);

    const changed = await listPaths(engine, 'BrokenLocal.dll', bytes);
    expect(changed.paths).toEqual(paths);
    expect(changed.listing.note).toBe(listing.note);
    const { key } = changed.rows[paths.indexOf('Kept')];
    expect((await engine.read(1, key, 'csharp')).text).toContain('return 42;');
});

test("dotnet engine skips a type whose name it can't read and keeps listing and reading the other types", async () => {
    const engine = connect();
    const text = `
        public class Wobble { public int Value; }
        public static class Kept { public static int Read() => 42; public static Wobble Make() => new Wobble(); }`;
    const bytes = await compileBytes('BrokenName', text);
    damageTypeName(bytes, 'Wobble');

    const { listing, rows, paths } = await listPaths(engine, 'BrokenName.dll', bytes);
    const { key } = rows[paths.indexOf('Kept')];

    expect(paths.filter(path => !path.startsWith('References'))).toEqual(['Kept', 'Kept.Read()', 'Kept.Make()']);
    expect(listing.note).toBe("1 symbol that the engine can't read not shown");
    expect((await engine.read(1, key, 'csharp')).text).toContain('return 42;');
    expect((await engine.read(1, key, 'il')).text).toContain('ldc.i4.s 42');
});

test("dotnet engine skips a nested type whose name it can't read and keeps listing and reading the outer type", async () => {
    const engine = connect();
    const text = 'public class Outer { public int Value; public class Wobble { } public class Kept { } }';
    const bytes = await compileBytes('BrokenNestedName', text);
    damageTypeName(bytes, 'Wobble');

    const { listing, rows, paths } = await listPaths(engine, 'BrokenNestedName.dll', bytes);

    expect(paths.filter(path => path.startsWith('Outer') && !path.endsWith('()'))).toEqual(['Outer', 'Outer.Value', 'Outer.Kept']);
    expect(listing.note).toBe("1 symbol that the engine can't read not shown");
    expect((await engine.read(1, rows[paths.indexOf('Outer')].key, 'csharp')).text).toContain('public int Value;');
});

test("dotnet engine skips a type whose name it can't read in a file with more than 64 KB of names", async () => {
    const engine = connect();
    const methods = Array.from({ length: 300 }, (_, index) => `public void ${'Long'.repeat(60)}${index}() { }`);
    const text = `public class Wobble { } public class Kept { public Wobble Value; public int Read() => 42; } public class Large { ${methods.join(' ')} }`;
    const bytes = await compileBytes('BrokenLargeName', text);
    damageTypeName(bytes, 'Wobble');

    const { listing, rows, paths } = await listPaths(engine, 'BrokenLargeName.dll', bytes);

    expect(paths).toContain('Kept.Value');
    expect(paths.filter(path => path.startsWith('Large.Long'))).toHaveLength(300);
    expect(listing.note).toBe("1 symbol that the engine can't read not shown");
    expect((await engine.read(1, rows[paths.indexOf('Kept')].key, 'csharp')).text).toContain('return 42;');
});

test("dotnet engine also counts the types nested in a type whose name it can't read", async () => {
    const text = 'public class Wobble { public class Inner { } } public class Kept { }';
    const bytes = await compileBytes('BrokenOuterName', text);
    damageTypeName(bytes, 'Wobble');

    const { listing, paths } = await listPaths(connect(), 'BrokenOuterName.dll', bytes);

    expect(paths).toContain('Kept');
    expect(paths).not.toContain('Inner');
    expect(listing.note).toBe("2 symbols that the engine can't read not shown");
});

test("dotnet engine skips a type whose namespace it can't read and keeps listing the other types", async () => {
    const bytes = await compileBytes('BrokenNamespace', 'namespace Lib { public class Wobble { } public class Kept { } }');
    const strings = findMetadataStream(bytes, '#Strings');
    const heap = Buffer.from(bytes.subarray(strings.start, strings.end));
    const [name, space] = ['Wobble', 'Lib'].map(text => heap.indexOf(`\0${text}\0`) + 1);
    const row = [name & 0xff, name >> 8, space & 0xff, space >> 8];
    patchBytes(bytes, row, [name & 0xff, name >> 8, 0xff, 0xff], findMetadataStream(bytes, '#~'));

    const { listing, paths } = await listPaths(connect(), 'BrokenNamespace.dll', bytes);

    expect(paths.filter(path => !path.startsWith('References') && !path.endsWith('()'))).toEqual(['Lib', 'Lib.Kept']);
    expect(listing.note).toBe("1 symbol that the engine can't read not shown");
});

test("dotnet engine finds the users of a type in a file whose types use, extend and return a type whose name it can't read", async () => {
    const engine = connect();
    const text = `
        public class Shape { }
        public class Wobble { public System.Func<object> Make() => () => new Shape(); }
        public class Sub : Wobble { }
        public class Kept
        {
            public object Create() => new Wobble();
            public object Make() => new Shape();
            public Shape Value;
            public Wobble Find(Shape shape) => null;
        }`;
    const bytes = await compileBytes('BrokenUser', text);
    damageTypeName(bytes, 'Wobble');

    const { rows, paths } = await listPaths(engine, 'BrokenUser.dll', bytes);
    const targetOf = (path: string) => formatTarget({ fileId: 1, key: rows[paths.indexOf(path)].key });
    const references = await engine.findReferences(targetOf('Shape'), 'csharp');

    expect(references.map(reference => reference.user)).toEqual(['Kept.Make()', 'Kept.Value', 'Kept.Find(Shape)'].map(targetOf));
});

test('dotnet engine lists a type that a crafted file nests in 2 types once and keeps reading the file', async () => {
    const engine = connect();
    const bytes = await compileBytes('TwiceNested', 'public class A { public class N { } } public class B { public class M { } }');
    const tables = findMetadataStream(bytes, '#~');
    // NestedClass rows (N, A), (M, B) become (N, A), (N, B)
    patchBytes(bytes, [4, 0, 2, 0, 5, 0, 3, 0], [4, 0, 2, 0, 4, 0, 3, 0], tables);

    const { listing, rows, paths } = await listPaths(engine, 'TwiceNested.dll', bytes);

    expect(paths.filter(path => /^[AB]\b/.test(path) && !path.endsWith(')'))).toEqual(['A', 'A.N', 'B']);
    expect(paths).toContain('M');
    expect(new Set(rows.map(row => row.key)).size).toBe(rows.length);
    expect(listing.note).toBe('');
    expect((await engine.read(1, rows[paths.indexOf('B')].key, 'csharp')).text).toContain('class B');
});

test("dotnet engine skips a type reference whose assembly it can't read and keeps the other missing files", async () => {
    await compileAssembly('Lib', 'namespace Moved { public class Thing { } }');
    const bytes = await compileBytes('BrokenRef', 'public class User { public Moved.Thing Value; }', ['Lib']);
    const strings = findMetadataStream(bytes, '#Strings');
    const heap = Buffer.from(bytes.subarray(strings.start, strings.end));
    const [name, space] = ['Thing', 'Moved'].map(text => heap.indexOf(`\0${text}\0`) + 1);
    // points the TypeRef row of Moved.Thing at AssemblyRef row 99, which the file doesn't have
    const row = [undefined, undefined, name & 0xff, name >> 8, space & 0xff, space >> 8];
    const scope = (99 << 2) | 2;
    patchBytes(bytes, row, [scope & 0xff, scope >> 8], findMetadataStream(bytes, '#~'));

    const { listing, paths } = await listPaths(connect(), 'BrokenRef.dll', bytes);

    expect(listing.missingFiles.map(missingFile => missingFile.name)).toEqual(['System.Runtime.dll', 'Lib.dll']);
    expect(paths).toContain('User.Value');
    expect(listing.note).toBe("1 reference that the engine can't read not shown");
});

test("dotnet engine opens a file with a type forwarder whose namespace it can't read", async () => {
    const engine = connect();
    await compileAssembly('Lib', 'namespace Moved { public class Thing { } }');
    const text = `
        [assembly: System.Runtime.CompilerServices.TypeForwardedTo(typeof(Moved.Thing))]
        public class Kept { public int Read() => 42; }`;
    const bytes = await compileBytes('BrokenForwarder', text, ['Lib']);
    const strings = findMetadataStream(bytes, '#Strings');
    const heap = Buffer.from(bytes.subarray(strings.start, strings.end));
    const [name, space] = ['Thing', 'Moved'].map(identifier => heap.indexOf(`\0${identifier}\0`) + 1);
    // an ExportedType row starts with 4 bytes of flags and a 4-byte TypeDef hint, 0 for a forwarder (ECMA-335 II.22.14)
    const row = [0, 0, 0x20, 0, 0, 0, 0, 0, name & 0xff, name >> 8];
    patchBytes(bytes, [...row, space & 0xff, space >> 8], [...row, 0xff, 0xff], findMetadataStream(bytes, '#~'));

    const { rows, paths } = await listPaths(engine, 'BrokenForwarder.dll', bytes);

    expect(paths).toContain('Kept.Read()');
    expect((await engine.read(1, rows[paths.indexOf('Kept')].key, 'csharp')).text).toContain('return 42;');
    expect(await engine.listStrings(1)).toEqual([]);
});

test('dotnet engine lists the other symbols and strings of a file with a method whose address is past 2 GB', async () => {
    const engine = connect();
    const bytes = await compileBytes('BrokenAddress', 'public class Kept { public string Read() => "kept"; public string Other() => "other"; }');
    const strings = findMetadataStream(bytes, '#Strings');
    const name = Buffer.from(bytes.subarray(strings.start, strings.end)).indexOf('\0Other\0') + 1;
    // a MethodDef row starts with a 4-byte address and 2 kinds of flags of 2 bytes each (ECMA-335 II.22.26)
    const row = [undefined, undefined, undefined, undefined, 0, 0, undefined, undefined, name & 0xff, name >> 8];
    patchBytes(bytes, row, [0xff, 0xff, 0xff, 0xff], findMetadataStream(bytes, '#~'));

    const { listing, paths } = await listPaths(engine, 'BrokenAddress.dll', bytes);

    expect(paths.filter(path => path.startsWith('Kept.'))).toEqual(['Kept.Read()', 'Kept.Kept()']);
    expect(listing.note).toBe("1 symbol that the engine can't read not shown");
    expect((await engine.listStrings(1)).map(string => string.text)).toEqual(['kept']);
});

test("dotnet engine doesn't show a size for a resource whose length runs past the resources", async () => {
    const drawing = await readFixture('Drawing.dll');
    const bytes = await drawing.bytes();
    const palette = [...(await Bun.file(new URL('fixture/src/Drawing/palette.txt', import.meta.url)).bytes()).subarray(0, 8)];
    patchBytes(bytes, [undefined, undefined, undefined, undefined, ...palette], [0xff, 0xff, 0xff, 0x7f]);

    const { rows, paths } = await listPaths(connect(), drawing.name, bytes);

    expect(rows[paths.indexOf('Resources.palette.txt')].detail).toBe('');
});

test("dotnet engine doesn't find a symbol for an outside target whose ID string it can't parse", async () => {
    const engine = connect();
    const drawing = await readFixture('Drawing.dll');
    await engine.open(drawing.name, drawing);

    expect(await engine.resolve('|Drawing|T:{')).toBeNull();
    expect(await engine.findReferences('|Drawing|T:{', 'csharp')).toEqual([]);
});

test('dotnet engine lists the strings of a file but one whose length runs past the heap', async () => {
    const engine = connect();
    const text = 'public static class Texts { public static string A() => "kept"; public static string B() => "broken"; }';
    const bytes = await compileBytes('BrokenString', text);
    // the #US entry of "broken": its length with the final byte, then its UTF-16 text
    const broken = [...Buffer.from('broken', 'utf16le')];
    patchBytes(bytes, [broken.length + 1, ...broken], [0x7f], findMetadataStream(bytes, '#US'));
    const fileId = await engine.open('BrokenString.dll', new File([bytes], 'BrokenString.dll'));

    expect((await engine.listStrings(fileId)).map(string => string.text)).toEqual(['kept']);
});

// points the TypeRef row of `Lib.Other\`3` at itself as its scope. The row's number comes from its offset in the #~
// stream, where the TypeRef rows of 6 bytes follow the header, a row count per table and the Module row of 10 bytes
// (ECMA-335 II.24.2.6).
function pointScopeAtItself(bytes: Uint8Array<ArrayBuffer>) {
    const tables = findMetadataStream(bytes, '#~');
    const strings = findMetadataStream(bytes, '#Strings');
    const heap = Buffer.from(bytes.subarray(strings.start, strings.end));
    const [name, space] = ['Other`3', 'Lib'].map(text => heap.indexOf(`\0${text}\0`) + 1);
    const offset = patchBytes(bytes, [undefined, undefined, name & 0xff, name >> 8, space & 0xff, space >> 8], [], tables);

    const presentTables = new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(tables.start + 8, true);
    const tableCount = [...presentTables.toString(2)].filter(bit => bit === '1').length;
    const row = (offset - (tables.start + 24 + tableCount * 4 + 10)) / 6 + 1;
    const scope = (row << 2) | 3;
    bytes.set([scope & 0xff, scope >> 8], offset);
}

// puts the file's only TypeSpec into its own signature as a modifier, so `Other<int, int, int>` becomes
// `Other<modopt(TypeSpec 1) int>` in a blob of the same length
function putSpecificationInItself(bytes: Uint8Array<ArrayBuffer>) {
    const offset = patchBytes(bytes, [7, 0x15, 0x12, undefined, 3, 8, 8, 8], [], findMetadataStream(bytes, '#Blob'));
    const typeSpecification = (1 << 2) | 2;
    bytes.set([1, 0x20, typeSpecification, 8], offset + 4);
}

test('dotnet engine writes the C# of a file with a generic instance whose type is its own scope or contains itself', async () => {
    await compileAssembly('Lib', 'namespace Lib { public class Other<A, B, C> { public void Run() { } } }');
    const text = [
        'public static class Kept { public static void Run() { System.Console.WriteLine(); } }',
        'public static class Broken { public static void Use() { new Lib.Other<int, int, int>().Run(); } }',
    ].join('\n');
    const compiled = await compileBytes('SelfNamed', text, ['Lib']);

    for (const breakFile of [pointScopeAtItself, putSpecificationInItself]) {
        const engine = connect();
        const bytes = compiled.slice();
        breakFile(bytes);
        const fileId = await engine.open('SelfNamed.dll', new File([bytes], 'SelfNamed.dll'));
        const rows = readRows(await engine.list(fileId));

        expect((await engine.read(fileId, rows.find(row => row.name === 'Kept')!.key, 'csharp')).text).toContain('Console.WriteLine();');
    }
});
