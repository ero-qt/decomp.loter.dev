import { expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm, requireWat2wasm } from './fixture/build';
import { readFixture } from './testing';
import { writeModuleWat } from './wat';

const roundTripFolder = fileURLToPath(new URL('../../artifacts/wasm-round-trip/', import.meta.url));

// writes the WAT into a file and builds it back with wat2wasm, with a name section for `--debug-names`
async function buildBack(name: string, wat: string, flags: string[]): Promise<Uint8Array> {
    mkdirSync(roundTripFolder, { recursive: true });
    const watFile = join(roundTripFolder, `${name}.wat`);
    await Bun.write(watFile, wat);

    buildWasm(requireWat2wasm(), watFile, join(roundTripFolder, name), flags);

    return Bun.file(join(roundTripFolder, name)).bytes();
}

function readLeb(bytes: Uint8Array, start: number): [value: number, end: number] {
    let value = 0;
    let index = start;
    for (let shift = 0; ; shift += 7) {
        const byte = bytes[index++];
        value |= (byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) {
            return [value, index];
        }
    }
}

// walks the sections after the 8 bytes of magic and version and returns where the custom section `name` starts
function findNameSection(bytes: Uint8Array): number {
    for (let offset = 8; offset < bytes.length; ) {
        const [size, contentStart] = readLeb(bytes, offset + 1);
        const [nameLength, nameStart] = readLeb(bytes, contentStart);
        if (bytes[offset] === 0 && new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength)) === 'name') {
            return offset;
        }

        offset = contentStart + size;
    }

    throw new Error("the module doesn't have a name section");
}

test("wasmparser's WAT of the unnamed fixture builds back to the module's bytes", async () => {
    const bytes = await (await readFixture('shapes-unnamed.wasm')).bytes();

    expect(await buildBack('shapes-unnamed.wasm', writeModuleWat(bytes), [])).toEqual(bytes);
});

// wat2wasm writes the names that wasmparser makes up for types and element segments, so only the name section grows
test("wasmparser's WAT of the named fixture builds back to the module's bytes up to its name section", async () => {
    const bytes = await (await readFixture('shapes.wasm')).bytes();
    const built = await buildBack('shapes.wasm', writeModuleWat(bytes), ['--debug-names']);
    const nameSection = findNameSection(bytes);

    expect(built.subarray(0, nameSection)).toEqual(bytes.subarray(0, nameSection));
    expect(findNameSection(built)).toBe(nameSection);
});
