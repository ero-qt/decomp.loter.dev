import type { Engine } from '#contract/engine';
import { join } from 'node:path';
import { useEngine } from '../shared/testing';
import { buildFixture } from './fixture/build';
import { createWasmHandlers } from './handlers';

let fixtureBuild: Promise<string> | undefined;

/** Reads a module of the fixture, like `shapes.wasm`, and builds the fixture first when its source changed. */
export async function readFixture(name: string): Promise<File> {
    fixtureBuild ??= buildFixture();
    const folder = await fixtureBuild;

    return new File([await Bun.file(join(folder, name)).bytes()], name);
}

/**
 * Serves the wasm engine in an in-thread worker during each test of a file and returns the function that connects a
 * test.
 */
export function useWasmEngine(): () => Engine {
    return useEngine(() => createWasmHandlers(), { timeLimitMs: 60000, cancelLimitMs: 10000 });
}
