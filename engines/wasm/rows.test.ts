import { failed, ok } from '#contract/reply';
import { readRows, type Row } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { createWasmHandlers } from './handlers';
import { writeLeb } from './module';
import { readFixture, useWasmEngine, writeModule } from './testing';

const connect = useWasmEngine();

// lists each row as its kind, its path like `Functions.area`, its detail and whether it has its own document
async function listFile(file: File): Promise<string[]> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    await engine.close(fileId);

    const paths: string[] = [];
    const describe = ({ kind, name, detail, flags }: Row, path: string) => {
        return `${kind} ${path}${detail === '' ? '' : ` ${detail}`}${modifiersOf(flags).includes('document') ? ' +' : ''}`;
    };

    return rows.map((row, index) => {
        paths.push(row.parent < 0 ? row.name : `${paths[row.parent]}.${row.name}`);

        return describe(row, paths[index]);
    });
}

test('wasm engine lists the sections of a module with their entries below them, and functions with their own documents', async () => {
    expect(await listFile(await readFixture('shapes.wasm'))).toEqual([
        'section Types +',
        'struct Types.shape (i32, i32) -> i32',
        'struct Types.type1 (i32, i32)',
        'struct Types.type2 () -> i32',
        'section Imports +',
        'reference Imports.log env.log (i32, i32)',
        'reference Imports.scale env.scale i32',
        'section Functions +',
        'function Functions.area (i32, i32) -> i32 +',
        'function Functions.perimeter (i32, i32) -> i32 +',
        'function Functions.describe (i32, i32) -> i32 +',
        'function Functions.func4 () -> i32 +',
        'section Tables +',
        'resource Tables.handlers 2 funcref',
        'section Memories +',
        'resource Memories.heap 1 page',
        'section Globals +',
        'variable Globals.count mut i32',
        'section Exports +',
        'section Elements +',
        'resource Elements.elem0',
        'section Data +',
        'resource Data.data0 10 bytes',
        'resource Data.data1 9 bytes',
        'resource Data.data2 1034 bytes',
    ]);
});

test('wasm engine names the entries of a module without a name section by their exports or import fields, else by their index', async () => {
    const rows = await listFile(await readFixture('shapes-unnamed.wasm'));

    expect(rows.filter(row => row.startsWith('function') || row.startsWith('reference'))).toEqual([
        'reference Imports.log env.log (i32, i32)',
        'reference Imports.scale env.scale i32',
        'function Functions.area (i32, i32) -> i32 +',
        'function Functions.func2 (i32, i32) -> i32 +',
        'function Functions.describe (i32, i32) -> i32 +',
        'function Functions.func4 () -> i32 +',
    ]);
    expect(rows).toContain('resource Memories.memory 1 page');
    expect(rows).toContain('variable Globals.global1 mut i32');
});

test('wasm engine refuses a component and a module that its reader stops in, and opens a module after that', async () => {
    const engine = connect();
    const component = new File([Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00)], 'app.wasm');
    const module = await (await readFixture('shapes.wasm')).bytes();
    const cut = new File([module.subarray(0, 40)], 'cut.wasm');

    await expect(engine.open(component.name, component)).rejects.toThrow('app.wasm is a WebAssembly component');
    await expect(engine.open(cut.name, cut)).rejects.toThrow("The engine can't read cut.wasm: ");
    await engine.close(await engine.open('shapes.wasm', new File([module], 'shapes.wasm')));
});

test('wasm engine refuses a module over 256 MB before it reads the module', async () => {
    const huge = { size: 256 * 1024 * 1024 + 1, bytes: () => Promise.reject(new Error('The engine read the module.')) } as unknown as Blob;

    expect(await createWasmHandlers().open(1, 'huge.wasm', huge, new AbortController().signal)).toEqual(
        failed("huge.wasm has more than 256 MB, which the engine can't open."),
    );
});

test('wasm engine counts the data segments over 4,096 bytes in the note of a module', async () => {
    const engine = connect();
    const readNote = async (...sizes: number[]) => {
        const segments = sizes.flatMap(size => [1, ...writeLeb(size), ...new Array<number>(size).fill(0)]);
        const file = new File([writeModule([[11, [sizes.length, ...segments]]])], 'data.wasm');

        return (await engine.list(await engine.open(file.name, file))).note;
    };

    expect(await readNote(4096)).toBe('');
    expect(await readNote(4096, 4097)).toBe('Cuts 1 data segment after 4,096 bytes.');
    expect(await readNote(4097, 5000)).toBe('Cuts 2 data segments after 4,096 bytes.');
});

test('wasm engine refuses other files and every call for a closed module', async () => {
    const handlers = createWasmHandlers();
    const signal = new AbortController().signal;
    const file = await readFixture('shapes.wasm');
    await handlers.open(1, file.name, file, signal);

    expect(await handlers.provide(1, file.name, file, signal)).toEqual(failed("The WebAssembly engine doesn't take other files."));
    expect(await handlers.close(1, signal)).toEqual(ok(undefined));

    const refusal = failed("The WebAssembly engine doesn't have an open file with the id 1.");

    expect(await handlers.close(1, signal)).toEqual(refusal);
    expect(await handlers.list(1, signal)).toEqual(refusal);
    expect(await handlers.read(1, 0, 'wat', signal)).toEqual(refusal);
    expect(await handlers.listStrings(1, signal)).toEqual(refusal);
    expect(await handlers.findReferences('1:8', 'wat', signal)).toEqual(ok([]));
});
