import { findRow } from '#contract/checking';
import { formatTarget } from '#contract/document';
import type { Engine } from '#contract/engine';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { readFixture, useWasmEngine } from './testing';

const connect = useWasmEngine();

// opens the fixture's module and returns the function that finds the target of the row with a path, like `Imports.log`
async function openModule(engine: Engine, name: string): Promise<(path: string) => string> {
    const file = await readFixture(name);
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));

    return path => formatTarget({ fileId, key: findRow(rows, path, file.name).key });
}

test('wasm engine describes a function with its signature in WAT, its index, offset, size and exports', async () => {
    const engine = connect();
    const targetOf = await openModule(engine, 'shapes.wasm');

    expect(await engine.describe(targetOf('Functions.area'), 'wat')).toEqual({
        text: '(func $area (param i32 i32) (result i32))',
        container: 'Functions',
        facts: [
            ['index', '1'],
            ['offset', '0x79'],
            ['size', '11 bytes'],
            ['exports', 'area'],
        ],
        missingFile: null,
    });
});

test('wasm engine describes imports, globals, types and sections in WAT with the section that contains them', async () => {
    const engine = connect();
    const targetOf = await openModule(engine, 'shapes.wasm');
    const describe = async (path: string) => {
        const { text, container } = (await engine.describe(targetOf(path), 'wat'))!;

        return `${text} in ${container}`;
    };

    expect(await describe('Imports.log')).toBe('(import "env" "log" (func $log (param i32 i32))) in Imports');
    expect(await describe('Imports.scale')).toBe('(import "env" "scale" (global $scale i32)) in Imports');
    expect(await describe('Globals.count')).toBe('(global $count (mut i32)) in Globals');
    expect(await describe('Types.shape')).toBe('(type $shape (func (param i32 i32) (result i32))) in Types');
    expect(await describe('Data.data1')).toBe('(data $data1) in Data');
    expect(await describe('Imports')).toBe('Imports in null');
});

test("wasm engine doesn't describe a local or a target outside its open modules and refuses another view", async () => {
    const engine = connect();
    const targetOf = await openModule(engine, 'shapes.wasm');

    expect(await engine.describe('L:0', 'wat')).toBeNull();
    expect(await engine.describe('9:1', 'wat')).toBeNull();
    expect(await engine.describe('|env.log', 'wat')).toBeNull();
    expect(await engine.resolve(targetOf('Functions.area'))).toBe(targetOf('Functions.area'));
    expect(await engine.resolve('|env.log')).toBeNull();
    await expect(engine.describe(targetOf('Functions.area'), 'c')).rejects.toThrow("The WebAssembly engine doesn't have the view c.");
});
