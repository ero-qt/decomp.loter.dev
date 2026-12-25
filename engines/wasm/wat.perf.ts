import { findRow } from '#contract/checking';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm, requireWat2wasm } from './fixture/build';
import { useWasmEngine } from './testing';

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

// opens the module, then reads its last function twice and logs each step's milliseconds
async function measureReads(file: File, lastFunction: string): Promise<number[]> {
    const engine = connect();
    let start = performance.now();
    const fileId = await engine.open(file.name, file);
    const { key } = findRow(readRows(await engine.list(fileId)), `Functions.${lastFunction}`, file.name);
    const times = [performance.now() - start];

    for (let read = 0; read < 2; read++) {
        start = performance.now();
        expect((await engine.read(fileId, key, 'wat')).text).toStartWith(`(func $${lastFunction}`);
        times.push(performance.now() - start);
    }

    console.log(`${file.name} of ${(file.size / 1e6).toFixed(1)} MB: open ${times.map(time => Math.round(time)).join(' ms, read ')} ms`);

    return times;
}

test('wasm engine reads a function of a 1 MB module from the WAT that its first read keeps', async () => {
    const [, first, second] = await measureReads(await buildModule('small.wasm', 6000), 'func5999');

    expect(second).toBeLessThan(first / 4);
}, 120000);

test('wasm engine reads a function of a 6 MB module in under 2 seconds without keeping its WAT', async () => {
    const [, first, second] = await measureReads(await buildModule('large.wasm', 40000), 'func39999');

    expect(Math.max(first, second)).toBeLessThan(2000);
}, 240000);
