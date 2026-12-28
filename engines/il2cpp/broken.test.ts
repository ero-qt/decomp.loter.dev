import { findRow } from '#contract/checking';
import { formatTarget } from '#contract/document';
import { EngineError } from '#contract/reply';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { readCyclicGame, readFixture, useIl2CppEngine } from './testing';

const connect = useIl2CppEngine();
const metadata = await readFixture('global-metadata.dat');

// the header's version and its 3rd section, the string section, in the version 31 layout of 8 bytes for each section
const versionOffset = 4;
const namesOffset = 8 + 2 * 8;
// the header's 20th and 21st sections, the type definitions with 88 bytes for each type and the images with 40
const typesOffset = 8 + 19 * 8;
const typeBytes = 88;
const imagesOffset = 8 + 20 * 8;
const imageBytes = 40;

async function changeMetadata(change: (view: DataView, bytes: Uint8Array) => void): Promise<File> {
    const bytes = new Uint8Array(await metadata.bytes());
    change(new DataView(bytes.buffer), bytes);

    return new File([bytes], 'global-metadata.dat');
}

test('il2cpp engine refuses a metadata version that LibCpp2IL reads neither old nor new', async () => {
    const engine = connect();
    const newer = await changeMetadata(view => view.setInt32(versionOffset, 110, true));
    const older = await changeMetadata(view => view.setInt32(versionOffset, 22, true));

    const newerText = "global-metadata.dat has version 110, which the engine can't read.";
    const olderText = "global-metadata.dat has version 22, which the engine can't read.";

    await expect(engine.open(newer.name, newer)).rejects.toThrow(new EngineError(newerText));
    await expect(engine.open(older.name, older)).rejects.toThrow(new EngineError(olderText));
});

test('il2cpp engine refuses scrambled or cut metadata as encrypted or damaged and opens good metadata after that', async () => {
    const engine = connect();
    const damaged = new EngineError('global-metadata.dat is encrypted or damaged.');
    const scrambledVersion = await changeMetadata(view => view.setInt32(versionOffset, 0x5a3c9e17, true));
    const cut = new File([metadata.slice(0, 200)], 'global-metadata.dat');
    const pastEnd = await changeMetadata((view, bytes) => view.setInt32(namesOffset, bytes.length - 4, true));
    const scrambledNames = await changeMetadata((view, bytes) => {
        const start = view.getInt32(namesOffset, true);
        bytes.fill(0xff, start, start + view.getInt32(namesOffset + 4, true));
    });

    for (const file of [scrambledVersion, cut, pastEnd, scrambledNames]) {
        await expect(engine.open(file.name, file)).rejects.toThrow(damaged);
    }
    expect(await engine.open(metadata.name, metadata)).toBeGreaterThan(0);
});

test('il2cpp engine opens metadata whose image starts before the first type', async () => {
    const engine = connect();

    for (const [firstType, typeCount] of [[-5, 3], [-1, 1], [-5, 8]]) {
        const damaged = await changeMetadata(view => {
            const lastImage = view.getInt32(imagesOffset, true) + imageBytes;
            view.setInt32(lastImage + 8, firstType, true);
            view.setInt32(lastImage + 12, typeCount, true);
        });
        const fileId = await engine.open(damaged.name, damaged);
        const rows = readRows(await engine.list(fileId));
        const object = findRow(rows, 'mscorlib.dll.System.Object', damaged.name);

        expect(rows.filter(row => row.parent < 0).map(row => row.name)).toEqual(['mscorlib.dll', 'Assembly-CSharp.dll']);
        expect((await engine.read(fileId, object.key, 'csharp')).text).toContain('public class Object');
    }
});

test('il2cpp engine describes the members after a type whose members start below index 0', async () => {
    const engine = connect();
    const damaged = await changeMetadata(view => {
        const shape = view.getInt32(typesOffset, true) + 21 * typeBytes;
        const [firstField, firstMethod, firstProperty, propertyCount] = [32, 36, 44, 66];

        for (const start of [firstField, firstMethod, firstProperty]) {
            view.setInt32(shape + start, -1, true);
        }
        view.setUint16(shape + propertyCount, 1, true);
    });
    const fileId = await engine.open(damaged.name, damaged);
    await engine.provide(fileId, 'GameAssembly.dll', await readFixture('GameAssembly.dll'));
    const rows = readRows(await engine.list(fileId));

    const describe = async (member: string) => {
        const { key } = findRow(rows, `Assembly-CSharp.dll.Shapes.Circle.${member}`, damaged.name);

        return (await engine.describe(formatTarget({ fileId, key }), 'csharp'))?.text;
    };

    expect(await describe('radius')).toBe('private float radius');
    expect(await describe('Area()')).toBe('public override float Area()');
    expect(await describe('Radius')).toBe('public float Radius');
});

test('il2cpp engine reads a game whose crafted metadata nests 2 types in each other', async () => {
    const engine = connect();
    const cyclic = await readCyclicGame('global-metadata.dat');
    const fileId = await engine.open(cyclic.name, cyclic);

    await engine.provide(fileId, 'GameAssembly.dll', await readCyclicGame('GameAssembly.dll'));
    const player = findRow(readRows(await engine.list(fileId)), 'Assembly-CSharp.dll.Player', cyclic.name);

    expect((await engine.read(fileId, player.key, 'csharp')).text).toContain('public A loop;');
}, 60000);
