import { findRow } from '#contract/checking';
import { formatTarget } from '#contract/document';
import type { Engine } from '#contract/engine';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { damageFunction, readFixture, useWasmEngine, writeModule } from './testing';

const connect = useWasmEngine();

async function openModule(engine: Engine, file: File): Promise<(path: string) => string> {
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    return path => formatTarget({ fileId, key: findRow(rows, path, file.name).key });
}

test('wasm engine finds the functions that call a function or an import and that use a global', async () => {
    const engine = connect();
    const targetOf = await openModule(engine, await readFixture('shapes.wasm'));
    const describe = targetOf('Functions.describe');

    expect(await engine.findReferences(targetOf('Functions.area'), 'wat')).toEqual([{ user: describe, ranges: null }]);
    expect(await engine.findReferences(targetOf('Imports.log'), 'wat')).toEqual([{ user: describe, ranges: null }]);
    expect(await engine.findReferences(targetOf('Globals.count'), 'wat')).toEqual([{ user: describe, ranges: null }]);
    expect(await engine.findReferences(targetOf('Imports.scale'), 'wat')).toEqual([{ user: targetOf('Functions.area'), ranges: null }]);
});

test("wasm engine doesn't find users of a function that only a table holds, of a section or outside its modules", async () => {
    const engine = connect();
    const targetOf = await openModule(engine, await readFixture('shapes.wasm'));

    expect(await engine.findReferences(targetOf('Functions.perimeter'), 'wat')).toEqual([]);
    expect(await engine.findReferences(targetOf('Imports'), 'wat')).toEqual([]);
    expect(await engine.findReferences('|env.log', 'wat')).toEqual([]);
    await expect(engine.findReferences(targetOf('Functions.area'), 'c')).rejects.toThrow("The WebAssembly engine doesn't have the view c.");
});

test('wasm engine finds the users of a function in a module whose other function has damaged code', async () => {
    const engine = connect();
    const targetOf = await openModule(engine, await damageFunction('perimeter'));

    expect(await engine.findReferences(targetOf('Functions.area'), 'wat')).toEqual([{ user: targetOf('Functions.describe'), ranges: null }]);
});

test('wasm engine finds users before the damaged code of a function and in the functions after it', async () => {
    // functions that call function 0, the first with 0xff after the call, which isn't an operator
    const damaged = [0, 0x10, 0, 0xff, 0x10, 1, 0x0b];
    const whole = [0, 0x10, 0, 0x0b];
    const bytes = writeModule([
        [1, [1, 0x60, 0, 0]],
        [3, [3, 0, 0, 0]],
        [10, [3, 2, 0, 0x0b, damaged.length, ...damaged, whole.length, ...whole]],
    ]);
    const engine = connect();
    const targetOf = await openModule(engine, new File([bytes], 'damaged.wasm'));

    expect(await engine.findReferences(targetOf('Functions.func0'), 'wat')).toEqual([
        { user: targetOf('Functions.func1'), ranges: null },
        { user: targetOf('Functions.func2'), ranges: null },
    ]);
    expect(await engine.findReferences(targetOf('Functions.func1'), 'wat')).toEqual([]);
});
