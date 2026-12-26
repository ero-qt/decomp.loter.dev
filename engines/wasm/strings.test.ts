import { expect, test } from 'bun:test';
import { readFixture, useWasmEngine } from './testing';

const connect = useWasmEngine();

async function listStrings(file: File): Promise<string[]> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);
    const strings = await engine.listStrings(fileId);

    expect(strings.every(({ user }) => user === null)).toBe(true);

    return strings.map(({ text }) => text);
}

test("wasm engine lists the UTF-8 texts of 4 or more characters in the module's data segments", async () => {
    const strings = await listStrings(await readFixture('shapes.wasm'));

    expect(strings.map(text => text.slice(0, 20))).toEqual(['héllo ✓', 'rectangle', 'a long note that the']);
    expect(strings[2]).toHaveLength(1000);
    expect(strings[2]).toEndWith('…');
});

test('wasm engine splits a data segment at control characters and bytes that are not UTF-8, and drops short runs', async () => {
    const module = await (await readFixture('shapes-unnamed.wasm')).bytes();
    const segment = new TextEncoder().encode('rectangle');
    const at = module.findIndex((_, index) => segment.every((byte, offset) => module[index + offset] === byte));
    const changed = module.slice();
    changed.set([0x72, 0x65, 0x63, 0x00, 0x61, 0x6e, 0x67, 0xff, 0x6c], at);

    expect((await listStrings(new File([changed], 'changed.wasm'))).map(text => text.slice(0, 7))).toEqual(['héllo ✓', 'a long ']);
});
