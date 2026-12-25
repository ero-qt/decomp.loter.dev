import { expect, test } from 'bun:test';
import { readFixture, useWasmEngine } from './testing';

const connect = useWasmEngine();
// the magic and the version word of a component, whose version differs from a module's 1
const componentStart = Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00);

test('wasm engine claims a module under any name by its magic', async () => {
    const engine = connect();
    const module = await readFixture('shapes.wasm');

    expect(await engine.claims('shapes.wasm', module)).toBe(true);
    expect(await engine.claims('data.bin', new File([module], 'data.bin'))).toBe(true);
});

test('wasm engine claims a component, which it refuses to open', async () => {
    expect(await connect().claims('app.wasm', new File([componentStart], 'app.wasm'))).toBe(true);
});

test("wasm engine doesn't claim a file named like a module without the magic or shorter than the magic", async () => {
    const engine = connect();

    expect(await engine.claims('notes.wasm', new File(['(module)'], 'notes.wasm'))).toBe(false);
    expect(await engine.claims('short.wasm', new File([Uint8Array.of(0x00, 0x61)], 'short.wasm'))).toBe(false);
});
