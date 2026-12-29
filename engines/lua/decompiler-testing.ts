import type { EngineHandlers } from '#contract/serve';
import { afterEach, beforeEach, expect, spyOn } from 'bun:test';
import * as unluac from 'unluac-js';
import { InThreadPartWorker } from '../shared/part-testing';
import { loadDecompiler } from './decompiler';
import { createLuaHandlers } from './handlers';
import { compileSource } from './testing';

/** The bytecode that the decompiler of `useTestDecompiler` crashes on. */
export const crashing = await compileSource('shapes.luac', 'crash()').bytes();
/** The bytecode that the decompiler of `useTestDecompiler` never finishes. */
export const endless = await compileSource('shapes.luac', 'endless(1)').bytes();

const { decompileRich } = unluac;

/**
 * Runs the decompiler in the test's thread during each test of a file, where it crashes on `crashing`, never finishes
 * `endless` and waits with the bytecode of `hold`. Checks after each test that no worker of the decompiler runs.
 */
export function useTestDecompiler() {
    const decompile = spyOn(unluac, 'decompileRich');
    // bytecode in hex -> the promise that the decompiler waits for
    const held = new Map<string, Promise<void>>();
    const workers: InThreadPartWorker[] = [];

    function countRunningWorkers(): number {
        return workers.filter(({ isStopped }) => !isStopped).length;
    }

    beforeEach(() => {
        held.clear();
        workers.length = 0;
        decompile.mockImplementation(async (bytes, options) => {
            const hex = (bytes as Uint8Array).toHex();
            if (hex === crashing.toHex()) {
                throw new WebAssembly.RuntimeError('Out of bounds memory access');
            }

            await (hex === endless.toHex() ? new Promise(() => {}) : held.get(hex));

            return decompileRich(bytes, options);
        });
    });

    afterEach(() => {
        expect(countRunningWorkers()).toBe(0);
        decompile.mockReset();
    });

    return {
        decompile,
        workers,
        countRunningWorkers,
        /** Keeps the decompiler from finishing the bytecode until the test calls the returned function. */
        hold(bytes: Uint8Array): () => void {
            const { promise, resolve } = Promise.withResolvers<void>();
            held.set(bytes.toHex(), promise);

            return resolve;
        },
        /** Creates the engine, which waits a minute for the scripts of a game by default. */
        createHandlers({ scriptLimitMs, waitMs = 60000 }: { scriptLimitMs?: number; waitMs?: number } = {}): EngineHandlers {
            return createLuaHandlers(() => {
                const worker = new InThreadPartWorker(loadDecompiler);
                workers.push(worker);

                return worker as unknown as Worker;
            }, scriptLimitMs, waitMs);
        },
    };
}
