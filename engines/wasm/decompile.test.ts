import { findRow } from '#contract/checking';
import { readRows, type Row } from '#contract/rows';
import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm, requireWat2wasm } from './fixture/build';
import { createWasmHandlers } from './handlers';
import { readModule, writeLeb } from './module';
import { readFixture, useWasmEngine, writeModule, writeProposalsModule } from './testing';
import { writeModuleWat, writeWat } from './wat';

const connect = useWasmEngine();
const roundTripFolder = fileURLToPath(new URL('../../artifacts/wasm-round-trip/', import.meta.url));

// writes the WAT into a file and builds it back with wat2wasm, with a name section for `--debug-names`
async function buildBack(name: string, wat: string, flags: string[]): Promise<Uint8Array<ArrayBuffer>> {
    mkdirSync(roundTripFolder, { recursive: true });
    const watFile = join(roundTripFolder, `${name}.wat`);
    await Bun.write(watFile, wat);

    buildWasm(requireWat2wasm(), watFile, join(roundTripFolder, name), flags);

    return Bun.file(join(roundTripFolder, name)).bytes();
}

function readLeb(bytes: Uint8Array, start: number): [value: number, end: number] {
    let value = 0;
    let index = start;
    for (let shift = 0; ; shift += 7) {
        const byte = bytes[index++];
        value |= (byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) {
            return [value, index];
        }
    }
}

// walks the sections after the 8 bytes of magic and version and returns where the custom section `name` starts
function findNameSection(bytes: Uint8Array): number {
    for (let offset = 8; offset < bytes.length; ) {
        const [size, contentStart] = readLeb(bytes, offset + 1);
        const [nameLength, nameStart] = readLeb(bytes, contentStart);
        if (bytes[offset] === 0 && new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength)) === 'name') {
            return offset;
        }

        offset = contentStart + size;
    }

    throw new Error("the module doesn't have a name section");
}

// opens the file and returns its rows and the function that reads the document of the row at a path, like
// `Functions.area`
async function openFile(file: File): Promise<{ rows: Row[]; read(path: string): Promise<string> }> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    return { rows, read: async path => (await engine.read(fileId, findRow(rows, path, file.name).key, 'wat')).text };
}

async function readDocument(file: File, path: string): Promise<string> {
    return (await openFile(file)).read(path);
}

// replaces the operator before the function's last `end` with 0xff, which isn't an operator
async function damageFunction(name: string): Promise<File> {
    const bytes = await (await readFixture('shapes.wasm')).bytes();
    const { body } = readModule(bytes).entries.function.find(entry => entry.name === name)!;
    bytes[body!.end - 2] = 0xff;

    return new File([bytes], 'damaged.wasm');
}

// writes a text as its length and its bytes, like the fields of an import
function writeText(text: string): number[] {
    return [text.length, ...Buffer.from(text)];
}

// writes a module with a function type in a recursion group, an import of each kind and custom sections between the
// other sections
function writeMixedModule(): Uint8Array<ArrayBuffer> {
    const customSection: [number, number[]] = [0, [...writeText('note'), 1, 2, 3]];
    const structType = [0x5f, 1, 0x7f, 1];
    const structFunctionType = [0x60, 1, 0x63, 0, 1, 0x7f];
    const emptyFunctionType = [0x60, 0, 0];
    const readField = [1, 1, 0x7f, 0x20, 0, 0xfb, 0x02, 0, 0, 0x0b];
    const callImport = [1, 1, 0x7e, 0x02, 0x40, 0x0c, 0, 0x0b, 0xd0, 0, 0x10, 0, 0x1a, 0x0b];

    return writeModule([
        customSection,
        [1, [2, 0x4e, 2, ...structType, ...structFunctionType, ...emptyFunctionType]],
        [
            2,
            [
                5,
                ...[...writeText('env'), ...writeText('log'), 0, 1],
                ...[...writeText('env'), ...writeText('handlers'), 1, 0x70, 0, 1],
                ...[...writeText('env'), ...writeText('heap'), 2, 0, 1],
                ...[...writeText('env'), ...writeText('scale'), 3, 0x7f, 0],
                ...[...writeText('env'), ...writeText('failure'), 4, 0, 2],
            ],
        ],
        customSection,
        [3, [2, 1, 2]],
        [4, [1, 0x70, 0, 1]],
        [5, [1, 0, 1]],
        [13, [1, 0, 2]],
        [6, [1, 0x7f, 0, 0x23, 0, 0x0b]],
        [7, [2, ...writeText('width'), 0, 1, ...writeText('size'), 3, 1]],
        [8, [2]],
        [9, [1, 0, 0x41, 0, 0x0b, 2, 1, 2]],
        [12, [1]],
        [10, [2, readField.length, ...readField, callImport.length, ...callImport]],
        customSection,
        [11, [1, 0, 0x41, 0, 0x0b, 1, 0x61]],
    ]);
}

// writes a number as 5 LEB128 bytes, like a linker that fills in the sizes later
function writePaddedLeb(value: number): number[] {
    return [...[0, 7, 14, 21].map(shift => ((value >>> shift) & 0x7f) | 0x80), value >>> 28];
}

// writes a module with an imported function and 200 functions, `func1` to `func200`, which each have 1 parameter more
// than the function before. The parameters of `func3` have the name of `func1`. The last function has 70,000 operators
// between the start of a block and the branch to its label.
function writeLongModule(): Uint8Array<ArrayBuffer> {
    const functions = Array.from({ length: 200 }, (_, index) => index);
    const longBody = [0, 0x02, 0x40, ...new Array<number>(70000).fill(0x01), 0x02, 0x40, 0x0c, 1, 0x0b, 0x0b, 0x0b];
    const bodies = functions.map(index => (index === 199 ? longBody : [0, 0x0b]));
    const localNames = [1, 3, 2, 0, ...writeText('func1'), 1, ...writeText('func1')];

    return writeModule([
        [1, [...writeLeb(200), ...functions.flatMap(count => [0x60, ...writeLeb(count), ...new Array<number>(count).fill(0x7f), 0])]],
        [2, [1, ...writeText('env'), ...writeText('log'), 0, 0]],
        [3, [...writeLeb(200), ...functions.flatMap(writeLeb)]],
        [10, [...writePaddedLeb(200), ...bodies.flatMap(body => [...writePaddedLeb(body.length), ...body])]],
        [0, [...writeText('name'), 2, localNames.length, ...localNames]],
    ]);
}

test("engine's WAT of the unnamed fixture builds back to the module's bytes", async () => {
    const bytes = await (await readFixture('shapes-unnamed.wasm')).bytes();

    expect(await buildBack('shapes-unnamed.wasm', writeModuleWat(bytes, readModule(bytes)), [])).toEqual(bytes);
});

// wat2wasm writes the names that the engine makes up for types, imports and element segments, so only the name section
// grows
test("engine's WAT of the named fixture builds back to the module's bytes up to its name section", async () => {
    const bytes = await (await readFixture('shapes.wasm')).bytes();
    const built = await buildBack('shapes.wasm', writeModuleWat(bytes, readModule(bytes)), ['--debug-names']);
    const nameSection = findNameSection(bytes);

    expect(built.subarray(0, nameSection)).toEqual(bytes.subarray(0, nameSection));
    expect(findNameSection(built)).toBe(nameSection);
});

test("wasm engine writes a function's document from its header to its end without the module's indent", async () => {
    const text = await readDocument(await readFixture('shapes.wasm'), 'Functions.area');

    expect(text.split('\n')).toEqual([
        '(func $area (param $width i32) (param $height i32) (result i32)',
        '  local.get $width',
        '  local.get $height',
        '  i32.mul',
        '  global.get $scale',
        '  i32.mul',
        ')',
        '',
    ]);
});

test("wasm engine writes a section's document as its title in a comment and its lines", async () => {
    const file = await readFixture('shapes.wasm');

    expect((await readDocument(file, 'Imports')).split('\n')).toEqual([
        ';; Imports',
        '(func $log (import "env" "log") (param i32 i32))',
        '(global $scale (import "env" "scale") i32)',
        '',
    ]);
    expect((await readDocument(file, 'Data')).split('\n').map(line => line.slice(0, 50))).toEqual([
        ';; Data',
        '(data (i32.const 0) "h\\c3\\a9llo \\e2\\9c\\93")',
        '(data (i32.const 16) "rectangle")',
        '(data (i32.const 32) "a long note that the engine ',
        '',
    ]);
    expect(await readDocument(file, 'Elements')).toBe(';; Elements\n(elem $elem0 (i32.const 0) funcref (ref.func $area) (ref.func $perimeter))\n');
    expect((await readDocument(file, 'Functions')).split('\n').filter(line => line.startsWith('(func'))).toHaveLength(4);
});

test("wasm engine cuts a data segment's line after 4,096 bytes and notes how many bytes it leaves out", async () => {
    mkdirSync(roundTripFolder, { recursive: true });
    const wat = join(roundTripFolder, 'big-data.wat');
    await Bun.write(wat, `(module (memory 1) (data (i32.const 0) "${'ab'.repeat(2500)}\\00"))`);
    buildWasm(requireWat2wasm(), wat, join(roundTripFolder, 'big-data.wasm'), []);

    const file = new File([await Bun.file(join(roundTripFolder, 'big-data.wasm')).bytes()], 'big-data.wasm');
    const line = (await readDocument(file, 'Data')).split('\n')[1];

    expect(line).toBe(`(data (i32.const 0) "${'ab'.repeat(2048)}") ;; 905 more bytes`);
});

test('wasm engine reads a function of a module whose other function has damaged code', async () => {
    const { read } = await openFile(await damageFunction('area'));

    expect((await read('Functions.perimeter')).split('\n')).toEqual([
        '(func $perimeter (param $width i32) (param $height i32) (result i32)',
        '  (local $sum i32)',
        '  block $label0',
        '    local.get $width',
        '    local.get $height',
        '    i32.add',
        '    local.set $sum',
        '    br $label0',
        '  end $label0',
        '  local.get $sum',
        '  local.get $sum',
        '  i32.add',
        ')',
        '',
    ]);
    expect((await read('Functions.describe')).split('\n').slice(0, 11)).toEqual([
        '(func $describe (param $width i32) (param $height i32) (result i32)',
        '  global.get $count',
        '  i32.const 1',
        '  i32.add',
        '  global.set $count',
        '  i32.const 0',
        '  i32.const 9',
        '  call $log',
        '  local.get $width',
        '  local.get $height',
        '  call $area',
    ]);
});

test('wasm engine throws for a function with an unknown operator and for one whose code ends inside an operator', async () => {
    // a `br_table` with 127 targets and without the bytes for them
    const cutBody = [0, 0x0e, 0x7f];
    const cut = writeModule([
        [1, [1, 0x60, 0, 0]],
        [3, [1, 0]],
        [10, [1, cutBody.length, ...cutBody]],
    ]);

    await expect(readDocument(await damageFunction('area'), 'Functions.area')).rejects.toThrow('Unknown operator');
    await expect(readDocument(new File([cut], 'cut.wasm'), 'Functions.func0')).rejects.toThrow("The module's code ends inside an operator.");
});

test("wasm engine throws for a function that the module's code section leaves out", async () => {
    const file = new File(
        [
            writeModule([
                [1, [1, 0x60, 0, 0]],
                [3, [2, 0, 0]],
                [10, [1, 2, 0, 0x0b]],
            ]),
        ],
        'short.wasm',
    );
    const { read } = await openFile(file);

    expect(await read('Functions.func0')).toBe('(func $func0\n)\n');
    await expect(read('Functions.func1')).rejects.toThrow("The module's code leaves out this function.");
});

test("wasm engine names a later function's parameters and the label of a block whose branch is 70,000 operators away", async () => {
    const { read } = await openFile(new File([writeLongModule()], 'long.wasm'));
    const lines = (await read('Functions.func200')).split('\n');

    expect(await read('Functions.func3')).toBe('(func $func3 (param $func1_1 i32) (param $func1_2 i32)\n)\n');
    expect(lines[1]).toBe('  block $label0');
    expect(lines.slice(-7)).toEqual(['    nop', '    block', '      br $label0', '    end', '  end $label0', ')', '']);
});

test('wasm engine stops a long function between 2 chunks of its code', async () => {
    const bytes = writeLongModule();
    const module = readModule(bytes);
    const readLong = (yieldTurn: () => Promise<void>) => writeWat(bytes, module, module.entries.function.at(-1)!, yieldTurn);
    let turns = 0;

    await readLong(async () => void turns++);
    expect(turns).toBe(2);

    turns = 0;
    const stopped = readLong(async () => {
        turns++;
        throw new Error('canceled');
    });
    await expect(stopped).rejects.toThrow('canceled');
    expect(turns).toBe(1);
});

test('wasm engine writes the same documents for reads that run beside each other and beside a canceled one', async () => {
    const handlers = createWasmHandlers();
    const { signal } = new AbortController();
    await handlers.open(1, 'long.wasm', new File([writeLongModule()], 'long.wasm'), signal);
    const rows = readRows((await handlers.list(1, signal)).value!);
    const keys = ['Functions', 'Functions.func3', 'Functions.func200', 'Imports'].map(path => findRow(rows, path, 'long.wasm').key);
    const read = async (key: number) => (await handlers.read(1, key, 'wat', signal)).value!.text;

    const canceled = expect(handlers.read(1, keys[0], 'wat', AbortSignal.abort())).rejects.toThrow('aborted');
    const beside = await Promise.all(keys.map(read));
    await canceled;

    for (const [index, key] of keys.entries()) {
        expect(await read(key)).toBe(beside[index]);
    }
});

test("wasm engine's section documents add up to the module's WAT, and its function documents add up to the Functions section", async () => {
    const files = [
        await readFixture('shapes.wasm'),
        await readFixture('shapes-unnamed.wasm'),
        new File([writeProposalsModule()], 'proposals.wasm'),
        new File([writeMixedModule()], 'mixed.wasm'),
        new File([writeLongModule()], 'long.wasm'),
    ];
    for (const file of files) {
        const bytes = await file.bytes();
        const { rows, read } = await openFile(file);
        const sections = new Map<string, string>();
        for (const { name } of rows.filter(row => row.kind === 'section')) {
            sections.set(name, (await read(name)).replace(`;; ${name}\n`, ''));
        }

        const functions: string[] = [];
        for (const { name } of rows.filter(row => row.kind === 'function')) {
            functions.push(await read(`Functions.${name}`));
        }

        // the module's code section is after every other section except the data section
        const inCodeOrder = [...sections.keys()].filter(name => name !== 'Functions' && name !== 'Data').concat('Functions');
        const lines = [...inCodeOrder, 'Data'].flatMap(name => (sections.get(name) ?? '').split('\n').slice(0, -1));

        expect(['(module', ...lines.map(line => `  ${line}`), ')', ''].join('\n')).toBe(writeModuleWat(bytes, readModule(bytes)));
        expect(functions.join('')).toBe(sections.get('Functions')!);
    }
});
