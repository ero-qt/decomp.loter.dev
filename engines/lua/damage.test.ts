import { ok } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { expect, test } from 'bun:test';
import { files, fixture } from './fixture';
import { createLuaHandlers } from './handlers';

const signal = new AbortController().signal;

// opens the bytes as `damaged.luac`, closes a file that opens and returns the refusal of any other
async function openDamaged(handlers: EngineHandlers, bytes: Uint8Array<ArrayBuffer>): Promise<string | undefined> {
    const { error } = await handlers.open(1, 'damaged.luac', new Blob([bytes]), signal);
    if (error === undefined) {
        await handlers.close(1, signal);
    }

    return error;
}

for (const file of [files.lua51, files.lua54, files.luajit]) {
    test(`lua engine refuses ${file.name} cut off after any byte and opens the next file`, async () => {
        const handlers = createLuaHandlers();
        const bytes = await file.bytes();

        for (let length = 0; length < bytes.length; length++) {
            expect([length, await openDamaged(handlers, bytes.slice(0, length))]).toEqual([
                length,
                expect.stringMatching(/^The engine can't read damaged\.luac: ./),
            ]);
        }

        expect(await handlers.open(2, fixture.file.name, fixture.file, signal)).toEqual(ok(undefined));
    }, 60000);

    test(`lua engine opens or refuses ${file.name} with any single byte changed and opens the next file`, async () => {
        const handlers = createLuaHandlers();
        const bytes = await file.bytes();

        for (let index = 0; index < bytes.length; index++) {
            const damaged = bytes.slice();
            damaged[index] ^= 0xff;

            const refusal = await openDamaged(handlers, damaged);
            if (refusal !== undefined) {
                expect(refusal).toStartWith("The engine can't read damaged.luac: ");
            }
        }

        expect(await handlers.open(2, fixture.file.name, fixture.file, signal)).toEqual(ok(undefined));
    }, 60000);
}
