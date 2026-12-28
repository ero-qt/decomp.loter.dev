import { readTokens } from '#contract/document';
import { ok } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { expect, test } from 'bun:test';
import { files, fixture } from './fixture';
import { createLuaHandlers } from './handlers';
import { startDecompiler, startInThreadDecompiler } from './testing';

const signal = new AbortController().signal;

// opens the bytes as `damaged.luac` and returns the refusal, or checks the document's layout, lists the strings and
// closes the file
async function openDamaged(handlers: EngineHandlers, bytes: Uint8Array<ArrayBuffer>): Promise<string | undefined> {
    const { error } = await handlers.open(1, 'damaged.luac', new Blob([bytes]), signal);
    if (error === undefined) {
        const { value } = await handlers.read(1, 0, 'lua', signal);
        readTokens(value!);
        expect(await handlers.listStrings(1, signal)).toHaveProperty('value');
        await handlers.close(1, signal);
    }

    return error;
}

for (const file of [files.lua51, files.lua54, files.luajit]) {
    test(`lua engine refuses ${file.name} cut off after any byte and opens the next file`, async () => {
        const handlers = createLuaHandlers(startInThreadDecompiler);
        const bytes = await file.bytes();

        for (let length = 0; length < bytes.length; length++) {
            expect([length, await openDamaged(handlers, bytes.slice(0, length))]).toEqual([
                length,
                expect.stringMatching(/^The engine can't read damaged\.luac: ./),
            ]);
        }

        expect(await handlers.open(2, fixture.file.name, fixture.file, signal)).toEqual(ok(undefined));
    }, 60000);

    test(`lua engine reads or refuses ${file.name} with any single byte changed and opens the next file`, async () => {
        const handlers = createLuaHandlers(startInThreadDecompiler);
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

test("lua engine refuses damaged files in the decompiler's own worker and opens the next file", async () => {
    const handlers = createLuaHandlers(startDecompiler);
    const bytes = await fixture.file.bytes();

    for (const length of [4, 12, 200, bytes.length - 1]) {
        expect(await openDamaged(handlers, bytes.slice(0, length))).toMatch(/^The engine can't read damaged\.luac: ./);
    }

    expect(await handlers.open(2, fixture.file.name, fixture.file, signal)).toEqual(ok(undefined));
});
