import { findRow } from '#contract/checking';
import { readRows, type Row } from '#contract/rows';
import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm, requireWat2wasm } from './fixture/build';
import { createWasmHandlers } from './handlers';
import { readModule, writeLeb } from './module';
import { damageFunction, readFixture, useWasmEngine, writeModule, writeProposalsModule } from './testing';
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
        '\tlocal.get $width',
        '\tlocal.get $height',
        '\ti32.mul',
        '\tglobal.get $scale',
        '\ti32.mul',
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
});

test("wasm engine lists the module's functions without their code in the Functions section's document", async () => {
    expect((await readDocument(await readFixture('shapes.wasm'), 'Functions')).split('\n')).toEqual([
        ';; Functions',
        '(func $area (param i32 i32) (result i32))',
        '(func $perimeter (param i32 i32) (result i32))',
        '(func $describe (param i32 i32) (result i32))',
        '(func $func4 (result i32))',
        '',
    ]);
    expect((await readDocument(await readFixture('shapes-unnamed.wasm'), 'Functions')).split('\n')).toEqual([
        ';; Functions',
        '(func $area (param i32 i32) (result i32))',
        '(func $func2 (param i32 i32) (result i32))',
        '(func $describe (param i32 i32) (result i32))',
        '(func $func4 (result i32))',
        '',
    ]);
});

test("wasm engine lists functions with damaged code, without code and without an entry for their type", async () => {
    const file = new File(
        [
            writeModule([
                [1, [1, 0x60, 0, 0]],
                [3, [3, 0, 5, 0]],
                [10, [2, 2, 0, 0xff, 2, 0, 0x0b]],
            ]),
        ],
        'untyped.wasm',
    );

    expect(await readDocument(file, 'Functions')).toBe(';; Functions\n(func $func0)\n(func $func1 (type $type5))\n(func $func2)\n');
});

test("wasm engine stops a section's document at the last line end within 10 MB and notes that it leaves out the rest", async () => {
    // 1,000 passive data segments of 4,096 zeros, which each take 12,298 characters
    const segment = [1, ...writeLeb(4096), ...new Array<number>(4096).fill(0)];
    const line = `(data "${'\\00'.repeat(4096)}")\n`;
    const file = new File([writeModule([[11, [...writeLeb(1000), ...new Array<number[]>(1000).fill(segment).flat()]]])], 'zeros.wasm');
    const text = await readDocument(file, 'Data');
    const shownLines = Math.floor((10 * 1024 * 1024 - ';; Data\n'.length) / line.length);

    expect(text.length).toBeLessThan(10 * 1024 * 1024 + 100);
    expect(text === `;; Data\n${line.repeat(shownLines)};; the rest of the section isn't shown\n`).toBeTrue();
});

test('wasm engine writes a section whose text is as long as the limit whole and stops reading a longer section', async () => {
    // 5,000 passive data segments of 100 bytes, which are 8 chunks
    const segment = [1, 100, ...new Array<number>(100).fill(0x61)];
    const bytes = writeModule([[11, [...writeLeb(5000), ...new Array<number[]>(5000).fill(segment).flat()]]]);
    const module = readModule(bytes);
    let turns = 0;
    const readData = (maxLength?: number) => writeWat(bytes, module, module.sections[0], async () => void turns++, maxLength);

    const whole = await readData();
    expect(turns).toBe(8);
    expect(await readData(whole.length)).toBe(whole);

    const lastLine = whole.lastIndexOf('\n', whole.length - 2) + 1;
    expect(await readData(whole.length - 1)).toBe(`${whole.slice(0, lastLine)};; the rest of the section isn't shown\n`);

    turns = 0;
    const firstLines = whole.split('\n').slice(0, 10);
    expect((await readData(1000)).split('\n')).toEqual([...firstLines, ";; the rest of the section isn't shown", '']);
    expect(turns).toBe(0);
});

test('wasm engine stops the list of functions at the limit and gives a cancel a turn between 2 functions', async () => {
    const bytes = writeModule([
        [1, [1, 0x60, 2, 0x7f, 0x7f, 0]],
        [3, [3, 0, 0, 0]],
    ]);
    const module = readModule(bytes);
    const section = module.sections.find(({ title }) => title === 'Functions')!;
    let turns = 0;
    const readFunctions = (maxLength?: number) => writeWat(bytes, module, section, async () => void turns++, maxLength);

    const lines = [0, 1, 2].map(index => `(func $func${index} (param i32 i32))\n`);
    const whole = `;; Functions\n${lines.join('')}`;
    expect(await readFunctions(whole.length)).toBe(whole);
    expect(turns).toBe(3);

    turns = 0;
    expect(await readFunctions(whole.length - 1)).toBe(`;; Functions\n${lines[0]}${lines[1]};; the rest of the section isn't shown\n`);
    expect(await readFunctions(20)).toBe(";; Functions\n;; the rest of the section isn't shown\n");
    expect(turns).toBe(2);
});

test('wasm engine stops inside an element segment whose line gets longer than the limit', async () => {
    // a segment with 1 function and a segment with 200,000 functions, which is 4 chunks
    const start = [0, 0x41, 0, 0x0b];
    const segments = [...start, 1, 0, ...start, ...writeLeb(200000), ...new Array<number>(200000).fill(0)];
    const bytes = writeModule([
        [1, [1, 0x60, 0, 0]],
        [3, [1, 0]],
        [9, [2, ...segments]],
    ]);
    const module = readModule(bytes);
    let turns = 0;
    const text = await writeWat(bytes, module, module.sections.at(-1)!, async () => void turns++, 1000);

    expect(text).toBe(";; Elements\n(elem $elem0 (i32.const 0) funcref (ref.func $func0))\n;; the rest of the section isn't shown\n");
    expect(turns).toBe(0);
});

test('wasm engine shows the start of a section whose line would be longer than a string can be', async () => {
    // a segment that uses a function with a name of 60,000 characters 40,000 times, which would be 2.4 GB
    const nameLength = writeLeb(60000);
    const names = [1, 0, ...nameLength, ...new Array<number>(60000).fill(0x61)];
    const file = new File(
        [
            writeModule([
                [1, [1, 0x60, 0, 0]],
                [3, [1, 0]],
                [9, [1, 0, 0x41, 0, 0x0b, ...writeLeb(40000), ...new Array<number>(40000).fill(0)]],
                [0, [4, ...new TextEncoder().encode('name'), 1, ...writeLeb(names.length), ...names]],
            ]),
        ],
        'named.wasm',
    );

    expect(await readDocument(file, 'Elements')).toBe(";; Elements\n;; the rest of the section isn't shown\n");
});

test('wasm engine writes an element section whose text is as long as the limit whole', async () => {
    const segment = [1, 0, 1, 0];
    const bytes = writeModule([
        [1, [1, 0x60, 0, 0]],
        [3, [1, 0]],
        [9, [...writeLeb(200), ...new Array<number[]>(200).fill(segment).flat()]],
    ]);
    const module = readModule(bytes);
    const readElements = (maxLength?: number) => writeWat(bytes, module, module.sections.at(-1)!, async () => {}, maxLength);
    const whole = await readElements();

    expect(whole.split('\n')).toHaveLength(202);
    expect(await readElements(whole.length)).toBe(whole);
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

test("wasm engine refuses a function whose code is damaged and keeps the module open", async () => {
    const engine = connect();
    const file = await damageFunction('area');
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    const read = (path: string) => engine.read(fileId, findRow(rows, path, file.name).key, 'wat');

    await expect(read('Functions.area')).rejects.toThrow(/^The engine can't read area: Unknown operator/);
    expect((await read('Functions.perimeter')).text).toStartWith('(func $perimeter ');
});

test("wasm engine refuses a function that uses a type which the module doesn't have", async () => {
    // a block whose type is the module's type 5
    const body = [0, 0x02, 5, 0x0b, 0x0b];
    const bytes = writeModule([
        [1, [1, 0x60, 0, 0]],
        [3, [1, 0]],
        [10, [1, body.length, ...body]],
    ]);

    await expect(readDocument(new File([bytes], 'untyped.wasm'), 'Functions.func0')).rejects.toThrow(
        /^The engine can't read func0: the module is damaged$/,
    );
});

test("wasm engine doesn't turn a cancel into a refusal", async () => {
    const handlers = createWasmHandlers();
    const file = await readFixture('shapes.wasm');
    const { signal } = new AbortController();
    await handlers.open(1, file.name, file, signal);
    const rows = readRows((await handlers.list(1, signal)).value!);

    await expect(handlers.read(1, findRow(rows, 'Functions.area', file.name).key, 'wat', AbortSignal.abort())).rejects.toThrow('aborted');
});

test('wasm engine reads a function of a module whose other function has damaged code', async () => {
    const { read } = await openFile(await damageFunction('area'));

    expect((await read('Functions.perimeter')).split('\n')).toEqual([
        '(func $perimeter (param $width i32) (param $height i32) (result i32)',
        '\t(local $sum i32)',
        '\tblock $label0',
        '\t\tlocal.get $width',
        '\t\tlocal.get $height',
        '\t\ti32.add',
        '\t\tlocal.set $sum',
        '\t\tbr $label0',
        '\tend $label0',
        '\tlocal.get $sum',
        '\tlocal.get $sum',
        '\ti32.add',
        ')',
        '',
    ]);
    expect((await read('Functions.describe')).split('\n').slice(0, 11)).toEqual([
        '(func $describe (param $width i32) (param $height i32) (result i32)',
        '\tglobal.get $count',
        '\ti32.const 1',
        '\ti32.add',
        '\tglobal.set $count',
        '\ti32.const 0',
        '\ti32.const 9',
        '\tcall $log',
        '\tlocal.get $width',
        '\tlocal.get $height',
        '\tcall $area',
    ]);
});

test('wasm engine refuses a function with an unknown operator and one whose code ends inside an operator', async () => {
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

test("wasm engine refuses a function that the module's code section leaves out", async () => {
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
    expect(lines[1]).toBe('\tblock $label0');
    expect(lines.slice(-7)).toEqual(['\t\tnop', '\t\tblock', '\t\t\tbr $label0', '\t\tend', '\tend $label0', ')', '']);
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

    const canceled = expect(handlers.read(1, keys[2], 'wat', AbortSignal.abort())).rejects.toThrow('aborted');
    const beside = await Promise.all(keys.map(read));
    await canceled;

    for (const [index, key] of keys.entries()) {
        expect(await read(key)).toBe(beside[index]);
    }
});

test("wasm engine's function documents and section documents without the Functions section add up to the module's WAT", async () => {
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
        for (const { name } of rows.filter(row => row.kind === 'section' && row.name !== 'Functions')) {
            sections.set(name, (await read(name)).replace(`;; ${name}\n`, ''));
        }

        const functions: string[] = [];
        for (const { name } of rows.filter(row => row.kind === 'function')) {
            functions.push(await read(`Functions.${name}`));
        }

        // the module's code section is after every other section except the data section
        const data = sections.get('Data') ?? '';
        sections.delete('Data');
        const lines = [...sections.values(), ...functions, data].flatMap(text => text.split('\n').slice(0, -1));
        // writes the tabs as the module's 2 spaces for each level
        const moduleLines = lines.map(line => `  ${line.replace(/^\t+/, tabs => '  '.repeat(tabs.length))}`);

        expect(['(module', ...moduleLines, ')', ''].join('\n')).toBe(writeModuleWat(bytes, readModule(bytes)));
    }
});
