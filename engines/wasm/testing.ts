import type { Engine } from '#contract/engine';
import { connectEngine } from '#contract/queue';
import { join } from 'node:path';
import { useEngine } from '../shared/testing';
import { buildFixture } from './fixture/build';
import { createWasmHandlers } from './handlers';
import { readModule, writeLeb } from './module';

const connectOptions = { timeLimitMs: 60000, cancelLimitMs: 10000 };
let fixtureBuild: Promise<string> | undefined;

/** Reads a module of the fixture, like `shapes.wasm`, and builds the fixture first when its source changed. */
export async function readFixture(name: string): Promise<File> {
    fixtureBuild ??= buildFixture();
    const folder = await fixtureBuild;

    return new File([await Bun.file(join(folder, name)).bytes()], name);
}

/** Replaces the operator before the last `end` of a function in `shapes.wasm` with 0xff, which isn't an operator. */
export async function damageFunction(name: string): Promise<File> {
    const bytes = await (await readFixture('shapes.wasm')).bytes();
    const { body } = readModule(bytes).entries.function.find(entry => entry.name === name)!;
    bytes[body!.end - 2] = 0xff;

    return new File([bytes], 'damaged.wasm');
}

/**
 * Serves the wasm engine in an in-thread worker during each test of a file and returns the function that connects a
 * test.
 */
export function useWasmEngine(): () => Engine {
    return useEngine(() => createWasmHandlers(), connectOptions);
}

/** Connects a test to the wasm engine in the in-thread worker that the test serves. */
export function connectWasm(): Engine {
    return connectEngine('engine.js', connectOptions);
}

/** Writes a module from its sections, each an id and its bytes, with each section's size before its bytes. */
export function writeModule(sections: [id: number, bytes: number[]][]): Uint8Array<ArrayBuffer> {
    const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

    return Uint8Array.from([...header, ...sections.flatMap(([id, bytes]) => [id, ...writeLeb(bytes.length), ...bytes])]);
}

/**
 * Writes a module with a struct type, a tag and a function that makes a struct and throws the tag, in bytes because the
 * wat2wasm of Ubuntu's wabt 1.0.34 doesn't build the GC and exception handling proposals.
 */
export function writeProposalsModule(): Uint8Array<ArrayBuffer> {
    const structType = [0x5f, 1, 0x7f, 1];
    const emptyFunctionType = [0x60, 0, 0];
    const body = [0, 0x41, 1, 0xfb, 0x00, 0, 0x1a, 0x08, 0, 0x0b];

    return writeModule([
        [1, [2, ...structType, ...emptyFunctionType]],
        [3, [1, 1]],
        [13, [1, 0, 1]],
        [10, [1, body.length, ...body]],
    ]);
}
