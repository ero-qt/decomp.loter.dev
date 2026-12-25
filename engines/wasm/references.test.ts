import { findRow } from '#contract/checking';
import { formatTarget } from '#contract/document';
import type { Engine } from '#contract/engine';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { readFixture, useWasmEngine } from './testing';

const connect = useWasmEngine();

async function openModule(engine: Engine, name: string): Promise<(path: string) => string> {
    const file = await readFixture(name);
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    return path => formatTarget({ fileId, key: findRow(rows, path, file.name).key });
}

test('wasm engine finds the functions that call a function or an import and that use a global', async () => {
    const engine = connect();
    const targetOf = await openModule(engine, 'shapes.wasm');
    const describe = targetOf('Functions.describe');

    expect(await engine.findReferences(targetOf('Functions.area'), 'wat')).toEqual([{ user: describe, ranges: null }]);
    expect(await engine.findReferences(targetOf('Imports.log'), 'wat')).toEqual([{ user: describe, ranges: null }]);
    expect(await engine.findReferences(targetOf('Globals.count'), 'wat')).toEqual([{ user: describe, ranges: null }]);
    expect(await engine.findReferences(targetOf('Imports.scale'), 'wat')).toEqual([{ user: targetOf('Functions.area'), ranges: null }]);
});

test("wasm engine doesn't find users of a function that only a table holds, of a section or outside its modules", async () => {
    const engine = connect();
    const targetOf = await openModule(engine, 'shapes.wasm');

    expect(await engine.findReferences(targetOf('Functions.perimeter'), 'wat')).toEqual([]);
    expect(await engine.findReferences(targetOf('Imports'), 'wat')).toEqual([]);
    expect(await engine.findReferences('|env.log', 'wat')).toEqual([]);
    await expect(engine.findReferences(targetOf('Functions.area'), 'c')).rejects.toThrow("The WebAssembly engine doesn't have the view c.");
});
