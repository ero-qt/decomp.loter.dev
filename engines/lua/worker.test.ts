import type { WorkerMessage } from '#contract/serve';
import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { fixture } from './fixture';

const workerPath = fileURLToPath(new URL('../../artifacts/site/engines/lua/worker.js', import.meta.url));

test("built worker replies with the size of the decompiler's memory after it opens a file", async () => {
    const worker = new Worker(workerPath, { type: 'module' });
    const { promise, resolve } = Promise.withResolvers<WorkerMessage>();
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
        if ('ready' in data) {
            worker.postMessage({ method: 'open', args: [1, fixture.file.name, fixture.file] });
        } else {
            resolve(data);
        }
    };

    const message = await promise;
    worker.terminate();

    expect(message).toEqual({ reply: { value: undefined }, wasmMemoryBytes: expect.any(Number) });
    expect('wasmMemoryBytes' in message && message.wasmMemoryBytes).toBeGreaterThan(1024 * 1024);
});

test("built worker doesn't have a path of the machine that built it", async () => {
    const script = await Bun.file(workerPath).text();

    expect(script.includes(process.cwd())).toBe(false);
});
