import { failed, ok } from '#contract/reply';
import { expect, test } from 'bun:test';
import { readVoidReply } from '../shared/dotnet/replies';
import { maxGameBytes, readGame } from './files';
import { games } from './fixture';
import { decompileAll, loadTestRuntime, readListing, writeChunks } from './testing';

const { exports } = await loadTestRuntime();

// counts the bytes that `slice` returns for a file, which gets a number of zeros after its own bytes
function countReads(file: File, zeros = 0) {
    const reads = { file, count: 0 };
    const slice = (start = 0, end = file.size + zeros) => {
        const part = file.slice(start, end);
        reads.count += Math.max(0, Math.min(end, file.size + zeros) - start);

        return part;
    };
    reads.file = { name: file.name, size: file.size + zeros, slice } as unknown as File;

    return reads;
}

// adds a number to the size of `FORM` and of the last chunk with the name
async function growChunk(file: File, name: string, bytes: number): Promise<File> {
    const grown = await file.bytes();
    const view = new DataView(grown.buffer);
    for (const offset of [4, Buffer.from(grown).lastIndexOf(name) + 4]) {
        view.setUint32(offset, view.getUint32(offset, true) + bytes, true);
    }

    return new File([grown], file.name);
}

// writes a texture chunk's body with a pointer to each texture's entry, which are as many bytes apart as `entrySize`
function writeTextures(count: number, entrySize: number): Uint8Array {
    const pointers = Array.from({ length: count }, (_, index) => 1000 + index * entrySize);

    return new Uint8Array(new Uint32Array([count, ...pointers, ...new Array(count * entrySize / 4).fill(7)]).buffer);
}

// reads the values that stay of a texture chunk's body, which starts at 24 in the read game
async function readTextures(textures: Uint8Array): Promise<number[]> {
    const { value } = await readGame('data.win', writeChunks('data.win', [['GEN8', []], ['TXTR', textures]]));

    return [...new Uint32Array(value!.slice(24).buffer)];
}

test.each(['studio1', 'studio20', 'studio22', 'studio2', 'studio2022', 'native'] as const)('the %s game reads the same without its textures and sounds', async name => {
    const bytes = await readGame('cut.win', games[name]);
    exports.Reset();

    expect(readVoidReply(exports.Open(1, 'whole.win', await games[name].bytes()))).toEqual(ok(undefined));
    expect(readVoidReply(exports.Open(2, 'cut.win', bytes.value!))).toEqual(ok(undefined));
    expect(readListing(exports, 2)).toEqual(readListing(exports, 1));
    expect(decompileAll(exports, 2)).toEqual(decompileAll(exports, 1));
});

test("readGame doesn't read the textures and the sounds of a game with 3 GB of them", async () => {
    const zeros = 3 * 1024 ** 3;
    const reads = countReads(await growChunk(games.studio2, 'AUDO', zeros), zeros);

    const { value } = await readGame('data.win', reads.file);

    expect(value!.length).toBeLessThan(games.studio2.size + 1024);
    expect(reads.count).toBeLessThan(games.studio2.size + 1024);
});

test('readGame keeps the textures and the sounds of a game with another chunk after them', async () => {
    const file = writeChunks('data.win', [['GEN8', [1]], ['TXTR', [2, 2]], ['AUDO', [3]], ['TAGS', [4]], ['AUDO', [5]]]);
    const kept = writeChunks('data.win', [['GEN8', [1]], ['TXTR', [2, 2]], ['AUDO', [3]], ['TAGS', [4]]]);

    expect(await readGame('data.win', file)).toEqual(ok(await kept.bytes()));
});

test("readGame leaves out the bytes after the end of the game's chunks", async () => {
    const file = writeChunks('data.win', [['GEN8', [1]], ['STRG', [2]]]);

    expect(await readGame('data.win', new File([file, 'more'], 'data.win'))).toEqual(ok(await file.bytes()));
});

test('readGame keeps an entry without an image for each texture and the entry size of the versions before 2.0.6', async () => {
    for (const entrySize of [12, 28]) {
        const [count, ...values] = await readTextures(writeTextures(3, entrySize));

        // the first entry starts after the count and 3 pointers
        expect([count, ...values.slice(0, 3)]).toEqual([3, 40, 68, 96]);
        expect(values.slice(3, 24)).toEqual(new Array(21).fill(0));
    }
    expect((await readTextures(writeTextures(3, 8))).slice(0, 10)).toEqual([3, 40, 48, 56, 0, 0, 0, 0, 0, 0]);
    expect((await readTextures(writeTextures(0, 0)))[0]).toBe(0);
});

test('readGame points a single entry of the versions from 2.0.6 to 2022.2 to an empty image', async () => {
    // the scale, the count of the smaller copies, the pointer to the image and the zeros before the image
    const textures = new Uint8Array(new Uint32Array([1, 32, 0, 0, 1000, 0]).buffer);

    expect((await readTextures(textures)).slice(0, 7)).toEqual([1, 32, 0, 0, 128, 0, 0]);
});

test('readGame keeps the entry size of 2022.3 and points each entry to the same empty image', async () => {
    expect((await readTextures(writeTextures(2, 16))).slice(0, 11)).toEqual([2, 36, 52, 0, 0, 0, 128, 0, 0, 0, 128]);
    expect((await readTextures(writeTextures(1, 16))).slice(0, 6)).toEqual([1, 32, 0, 0, 0, 128]);
    expect((await readTextures(writeTextures(1, 8))).slice(0, 6)).toEqual([1, 32, 0, 0, 0, 0]);
});

test('readGame refuses a game with zeros in place of its later chunks before it reads the zeros', async () => {
    const zeros = 1024 ** 2;
    const start = writeChunks('data.win', [['GEN8', []]], zeros + 8);
    const reads = countReads(new File([start, new Uint8Array(zeros)], 'data.win'));

    expect((await readGame('data.win', reads.file)).error).toBe("data.win isn't a readable GameMaker game.");
    expect(reads.count).toBeLessThan(100);
});

test('readGame refuses a game with more chunks than a game can have before it reads all of their headers', async () => {
    const reads = countReads(writeChunks('data.win', new Array(10_000).fill(['GEN8', []])));

    expect((await readGame('data.win', reads.file)).error).toBe("data.win isn't a readable GameMaker game.");
    expect(reads.count).toBeLessThan(3000);
});

test('readGame refuses a texture list with more textures than the chunk has room for', async () => {
    const textures = new Uint8Array(new Uint32Array([0x7fffffff, 1000, 1016]).buffer);

    expect(await readGame('data.win', writeChunks('data.win', [['GEN8', []], ['TXTR', textures]]))).toEqual(
        failed("data.win isn't a readable GameMaker game."),
    );
});

test('readGame reads a game of exactly the limit', async () => {
    // the headers of the 2 chunks and of FORM have 24 bytes
    const game = writeChunks('data.win', [['GEN8', []], ['STRG', new Uint8Array(maxGameBytes - 24)]]);

    expect((await readGame('data.win', game)).value).toHaveLength(maxGameBytes);
});

test('readGame refuses a game 1 byte over the limit before it reads more than the chunk headers', async () => {
    const game = writeChunks('data.win', [['GEN8', []], ['STRG', []]]);
    const zeros = maxGameBytes + 1 - game.size;
    const reads = countReads(await growChunk(game, 'STRG', zeros), zeros);

    expect(await readGame('data.win', reads.file)).toEqual(failed("data.win has more than 64 MB, which the engine can't open."));
    expect(reads.count).toBeLessThan(100);
});
