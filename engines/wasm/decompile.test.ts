import { findRow } from '#contract/checking';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm, requireWat2wasm } from './fixture/build';
import { readModule } from './module';
import { readFixture, useWasmEngine } from './testing';
import { writeModuleWat } from './wat';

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

// opens the file and reads the document of the row at the path, like `Functions.area`
async function readDocument(file: File, path: string): Promise<string> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const { key } = findRow(readRows(await engine.list(fileId)), path, file.name);

    return (await engine.read(fileId, key, 'wat')).text;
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
