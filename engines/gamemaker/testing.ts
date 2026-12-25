import type { Engine } from '#contract/engine';
import { beforeAll } from 'bun:test';
import { pathToFileURL } from 'node:url';
import { readReply } from '../shared/dotnet/replies';
import { useEngine } from '../shared/testing';
import { frameworkFolder, publishEngine } from './build';
import { createGameMakerHandlers } from './handlers';
import type { GameListing } from './rows';
import { type GameMakerExports, type GameMakerRuntime, loadRuntime } from './runtime';

/** The options that a test connects the engine with. */
export const connectOptions = { timeLimitMs: 120000, cancelLimitMs: 10000 };

let runtimeLoad: Promise<GameMakerRuntime> | undefined;

async function publishAndLoad(): Promise<GameMakerRuntime> {
    await publishEngine();

    return loadRuntime(pathToFileURL(`${frameworkFolder}/dotnet.js`).href);
}

/** Publishes the engine when its stamp is stale and loads the published runtime, once in a process. */
export function loadTestRuntime(): Promise<GameMakerRuntime> {
    runtimeLoad ??= publishAndLoad();

    return runtimeLoad;
}

/**
 * Serves the GameMaker engine in an in-thread worker during each test of a file and returns the function that connects
 * a test.
 */
export function useGameMakerEngine(): () => Engine {
    // publishes before the file's first test because a publish on a fresh checkout takes longer than a test's 5 seconds
    beforeAll(loadTestRuntime, connectOptions.timeLimitMs);

    return useEngine(() => createGameMakerHandlers(loadTestRuntime), connectOptions);
}

/** Reads the listing of an open game from the exports. */
export function readListing(exports: GameMakerExports, fileId: number): GameListing {
    return readReply<GameListing>(exports.List(fileId)).value!;
}

/** Decompiles each code entry of an open game that decompiles on its own, by the entry's name. */
export function decompileAll(exports: GameMakerExports, fileId: number): Record<string, string> {
    const { entries } = readListing(exports, fileId);
    const texts = entries.flatMap(({ name, canDecompile }, index) => {
        return canDecompile ? [[name, readReply<string>(exports.Read(fileId, index)).value!]] : [];
    });

    return Object.fromEntries(texts);
}

/** Finds the item that the list in a chunk of a game, like `CODE`, points to with the pointer at the index. */
export function findItem(bytes: Uint8Array, chunkName: string, index: number): { view: DataView; pointer: number; item: number } {
    const view = new DataView(bytes.buffer);
    const pointer = Buffer.from(bytes).indexOf(chunkName) + 12 + index * 4;

    return { view, pointer, item: view.getUint32(pointer, true) };
}

/** Returns the bytes of a game whose first code entry starts with an instruction that doesn't exist. */
export async function breakFirstCode(file: File): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = await file.bytes();
    const { view, item } = findItem(bytes, 'CODE', 0);

    // replaces the opcode of the first instruction, which the entry points to from its fourth field
    bytes[item + 12 + view.getInt32(item + 12, true) + 3] = 0xff;

    return bytes;
}

/** Writes a file with the chunks of a game, whose `FORM` has the size of the chunks unless the test passes another. */
export function writeChunks(name: string, chunks: [name: string, body: Uint8Array | number[]][], size?: number): File {
    const parts = chunks.flatMap(([chunkName, body]) => [chunkName, new Uint32Array([body.length]), new Uint8Array(body)]);
    const length = new Blob(parts).size;

    return new File(['FORM', new Uint32Array([size ?? length]), ...parts], name);
}
