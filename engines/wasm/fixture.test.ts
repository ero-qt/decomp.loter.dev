import { expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture/build';
import { readFixture } from './testing';

test('buildFixture writes the same bytes on every build', async () => {
    const again = fileURLToPath(new URL('../../artifacts/wasm-fixture-again/', import.meta.url));
    rmSync(again, { recursive: true, force: true });

    await buildFixture(again);

    for (const name of ['shapes.wasm', 'shapes-unnamed.wasm']) {
        expect(await Bun.file(join(again, name)).bytes()).toEqual(await (await readFixture(name)).bytes());
    }

    rmSync(again, { recursive: true, force: true });
});

test("fixture's unnamed module is the named module without its name section", async () => {
    const named = await (await readFixture('shapes.wasm')).bytes();
    const unnamed = await (await readFixture('shapes-unnamed.wasm')).bytes();

    expect(named.subarray(0, unnamed.length)).toEqual(unnamed);
    expect(new TextDecoder().decode(named.subarray(unnamed.length))).toContain('name');
});
