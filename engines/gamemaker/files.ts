import { failed, ok, type Reply } from '#contract/reply';
import { createRefusals } from '../shared/refusals';

export const refusals = createRefusals('GameMaker');

/**
 * The most bytes that the engine reads of a game. A game of this size that only has code takes 1 minute to open, while
 * the page stops an engine after 2 minutes. Its code takes about 1.3 GB of wasm memory, which ends at 2 GB.
 */
export const maxGameBytes = 64 * 1024 * 1024;

/** A chunk of a game file, whose header has the chunk's 4 letters and the size of the body after the header. */
interface Chunk {
    name: string;
    start: number;
    end: number;
}

const headerSize = 8;
// the most chunks of a game, about 7 times the 35 of a game with every chunk that UndertaleModLib knows
const maxChunks = 256;
// the name that `readHeader` reads from zeros, which fill the missing parts of a file that didn't download completely
const missingName = '\0\0\0\0';
const latin1 = new TextDecoder('latin1');

async function readHeader(file: Blob, start: number): Promise<Chunk | undefined> {
    const bytes = await file.slice(start, start + headerSize).bytes();
    if (bytes.length < headerSize) {
        return undefined;
    }

    const size = new DataView(bytes.buffer).getUint32(4, true);

    return { name: latin1.decode(bytes.subarray(0, 4)), start, end: start + headerSize + size };
}

/**
 * Returns whether a file is a game by the name of its first chunk, because an AIFF sound and GameMaker's own audio
 * files have the magic `FORM` too.
 */
export async function claimsGame(file: Blob): Promise<boolean> {
    const [form, first] = await Promise.all([readHeader(file, 0), readHeader(file, headerSize)]);

    return form?.name === 'FORM' && first?.name === 'GEN8';
}

// lists the chunks inside FORM, or returns `undefined` for a file that is cut off or isn't a game
async function listChunks(file: Blob): Promise<Chunk[] | undefined> {
    const form = await readHeader(file, 0);
    if (form?.name !== 'FORM' || form.end > file.size) {
        return undefined;
    }

    const chunks: Chunk[] = [];
    for (let start = headerSize; start < form.end; start = chunks.at(-1)!.end) {
        const chunk = await readHeader(file, start);
        if (!chunk || chunk.end > form.end || chunk.name === missingName || chunks.length === maxChunks) {
            return undefined;
        }

        chunks.push(chunk);
    }

    return chunks;
}

// the most textures of a game, because an image points to its texture with 16 bits
const maxTextures = 0x10000;
// the distance between the starts of the images, where UndertaleModLib looks for them
const imageAlignment = 0x80;
// an image without pixels in the format QOI, with the magic, the width, the height and the length of the pixels
const emptyImage = [...new TextEncoder().encode('fioq'), 1, 0, 1, 0, 0, 0, 0, 0];

/** The parts of a texture entry that UndertaleModLib takes a game's version from. */
interface EntryLayout {
    size: number;
    /** The place of the pointer to the image, which only entries with an image have. */
    imageOffset?: number;
}

// the entries of the versions before 2.0.6 and of the versions 2022.3 to 2022.8
const earlyLayout: EntryLayout = { size: 8 };
const markedLayout: EntryLayout = { size: 16, imageOffset: 12 };
// an entry with the size of the longest entry, which games have since 2022.9
const longestLayout: EntryLayout = { size: 28 };
// a single entry of the versions 2.0.6 to 2022.2, which ends with zeros like the space before the image in a game
const singleLayout: EntryLayout = { size: 28, imageOffset: 8 };

/** The start of a game's texture chunk, which has the count of the textures and a pointer to each texture's entry. */
interface TextureList {
    count: number;
    layout: EntryLayout;
}

// checks for the version like UndertaleModLib, by the distance of the first 2 entries or by the values of a single
// entry, where an older game has a 0 after the entry
function findLayout(count: number, readValue: (index: number) => number): EntryLayout {
    if (count === 1) {
        if (readValue(5) > 0) {
            return markedLayout;
        }

        return readValue(4) > 0 ? singleLayout : longestLayout;
    }

    const distance = readValue(2) - readValue(1);

    return [earlyLayout, markedLayout].find(({ size }) => size === distance) ?? longestLayout;
}

// returns `undefined` for a chunk that is too short for its count
async function readTextureList(file: Blob, { start, end }: Chunk): Promise<TextureList | undefined> {
    const bodyStart = start + headerSize;
    const body = new DataView(await file.slice(bodyStart, Math.min(bodyStart + 24, end)).arrayBuffer());
    const readValue = (index: number) => body.byteLength >= index * 4 + 4 ? body.getUint32(index * 4, true) : 0;

    const count = readValue(0);
    if (count > maxTextures || bodyStart + 4 + count * 4 > end) {
        return undefined;
    }

    return { count, layout: findLayout(count, readValue) };
}

/**
 * Writes a texture chunk for the start offset with an entry for each texture but without the images. Keeps the entries
 * because UndertaleModLib throws when a texture group points to a missing one. It also takes the versions 2.0.6 and
 * 2022.3 from the entries of some games, and the GML of a 2022.3 game has 1 in place of `true` without its version.
 */
function writeEmptyTextures({ count, layout }: TextureList, start: number): Uint8Array<ArrayBuffer> {
    const entriesStart = start + headerSize + 4 + count * 4;
    const imageStart = Math.ceil((entriesStart + count * layout.size) / imageAlignment) * imageAlignment;
    // ends with the zeros up to the next image, because the library reads them before each image
    const bytes = new Uint8Array(imageStart + imageAlignment - start);
    const view = new DataView(bytes.buffer);

    bytes.set(new TextEncoder().encode('TXTR'));
    view.setUint32(4, bytes.length - headerSize, true);
    view.setUint32(headerSize, count, true);
    for (let index = 0; index < count; index++) {
        const entry = entriesStart + index * layout.size;
        view.setUint32(headerSize + 4 + index * 4, entry, true);

        // points to 1 image from all entries, because the library follows the pointer of an entry when it looks for the
        // version. The other entries are like the entries of a game with its textures in other files.
        if (layout.imageOffset !== undefined) {
            view.setUint32(entry - start + layout.imageOffset, imageStart, true);
        }
    }

    bytes.set(emptyImage, imageStart - start);

    return bytes;
}

/**
 * Reads the bytes of a game for UndertaleModLib without the images and sounds at the end of the game, because they are
 * most of a large game and the code doesn't use them. Refuses a file that isn't a game and a game over the limit.
 */
export async function readGame(name: string, file: Blob): Promise<Reply<Uint8Array>> {
    const unreadable = failed(`${name} isn't a readable GameMaker game.`);
    const chunks = await listChunks(file);
    if (!chunks?.length) {
        return unreadable;
    }

    const kept = chunks.findLastIndex(chunk => chunk.name !== 'TXTR' && chunk.name !== 'AUDO') + 1;
    const end = chunks[kept - 1]?.end ?? headerSize;
    if (end > maxGameBytes) {
        return refusals.largeFile(name, maxGameBytes);
    }

    const parts: BlobPart[] = [file.slice(0, end)];
    const textureChunk = chunks.slice(kept).find(chunk => chunk.name === 'TXTR');
    if (textureChunk) {
        const textures = await readTextureList(file, textureChunk);
        if (!textures) {
            return unreadable;
        }

        parts.push(writeEmptyTextures(textures, end));
    }

    const bytes = await new Blob(parts).bytes();
    // writes the size of FORM without the parts that are left out
    new DataView(bytes.buffer).setUint32(4, bytes.length - headerSize, true);

    return ok(bytes);
}
