import { findRow } from '#contract/checking';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm, requireWat2wasm } from './fixture/build';
import { writeLeb } from './module';
import { useWasmEngine, writeModule } from './testing';

const connect = useWasmEngine();
const perfFolder = fileURLToPath(new URL('../../artifacts/wasm-perf/', import.meta.url));

// writes a module of functions that each add up their 2 parameters 25 times, about 155 bytes each
async function buildModule(name: string, functionCount: number): Promise<File> {
    const body = '    local.get 0\n    local.get 1\n    i32.add\n    drop\n'.repeat(25);
    const functions = Array.from({ length: functionCount }, (_, index) => {
        return `  (func (param i32 i32)\n${body}  )\n`;
    });

    mkdirSync(perfFolder, { recursive: true });
    await Bun.write(join(perfFolder, `${name}.wat`), `(module\n${functions.join('')})\n`);
    buildWasm(requireWat2wasm(), join(perfFolder, `${name}.wat`), join(perfFolder, name), []);

    return new File([await Bun.file(join(perfFolder, name)).bytes()], name);
}

test('wasm engine reads a function of a 6 MB module in under 100 ms', async () => {
    const engine = connect();
    const file = await buildModule('large.wasm', 40000);
    const fileId = await engine.open(file.name, file);
    const { key } = findRow(readRows(await engine.list(fileId)), 'Functions.func39999', file.name);

    const start = performance.now();
    const { text } = await engine.read(fileId, key, 'wat');
    const readMs = performance.now() - start;
    console.log(`${file.name} of ${(file.size / 1e6).toFixed(1)} MB: read ${Math.round(readMs)} ms`);

    expect(text).toStartWith('(func $func39999');
    expect(readMs).toBeLessThan(100);
}, 240000);

test('wasm engine reads a function with 5,000 locals in under 2 seconds', async () => {
    const engine = connect();
    const body = [1, ...writeLeb(5000), 0x7f, 0x0b];
    const bytes = writeModule([
        [1, [1, 0x60, 0, 0]],
        [3, [1, 0]],
        [10, [1, ...writeLeb(body.length), ...body]],
    ]);
    const file = new File([bytes], 'locals.wasm');
    const fileId = await engine.open(file.name, file);
    const { key } = findRow(readRows(await engine.list(fileId)), 'Functions.func0', file.name);

    const start = performance.now();
    const { text } = await engine.read(fileId, key, 'wat');
    const readMs = performance.now() - start;
    console.log(`${file.name}: read ${Math.round(readMs)} ms`);

    expect(text).toEndWith('(local $var4999 i32)\n)\n');
    expect(readMs).toBeLessThan(2000);
});
