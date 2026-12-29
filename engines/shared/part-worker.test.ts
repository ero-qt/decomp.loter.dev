import { afterEach, expect, spyOn, test } from 'bun:test';
import { InThreadPartWorker } from './part-testing';
import { createWorkerStarter, type LoadReader, type PartMessage } from './part-worker';

// collects the messages of a worker that loads with `load` and gets the parts once it's ready
async function collectMessages(load: LoadReader, ...parts: Uint8Array[]): Promise<PartMessage[]> {
    const messages: PartMessage[] = [];
    const worker = new InThreadPartWorker(load);
    worker.addEventListener('message', event => {
        messages.push((event as MessageEvent<PartMessage>).data);
        const part = parts.shift();
        if (part) {
            worker.postMessage(part);
        }
    });
    await Bun.sleep(30);

    return messages;
}

afterEach(() => {
    delete (globalThis as { trustedTypes?: unknown }).trustedTypes;
});

test("part worker posts that it's ready and then the result of each part", async () => {
    expect(await collectMessages(async () => bytes => bytes.length, Uint8Array.of(1, 2), new Uint8Array())).toEqual([
        { ready: true },
        { result: 2 },
        { result: 0 },
    ]);
});

test("part worker posts a crash for a part that throws and for a result that a message can't have", async () => {
    const run = ([first]: Uint8Array) => {
        if (first === 0) {
            throw new Error('Out of bounds memory access');
        }

        return () => {};
    };

    expect(await collectMessages(async () => run, Uint8Array.of(0), Uint8Array.of(1))).toEqual([
        { ready: true },
        { stopped: 'crash' },
        { stopped: 'crash' },
    ]);
});

test("part worker posts the error's text when its library doesn't load", async () => {
    expect(await collectMessages(() => Promise.reject(new Error('Failed to fetch')))).toEqual([{ loadError: 'Failed to fetch' }]);
});

test('createWorkerStarter starts a module worker with the URL of a policy where the browser has trusted types', () => {
    const url = new URL('https://decomp.example/engines/text/part-worker.js');
    const created = spyOn(globalThis, 'Worker').mockImplementation((() => ({})) as never);
    const trustedTypes = {
        createPolicy: (_: string, policy: { createScriptURL(): string }) => ({
            createScriptURL: () => ({ trusted: policy.createScriptURL() }),
        }),
    };

    try {
        createWorkerStarter(url)();
        Object.assign(globalThis, { trustedTypes });
        createWorkerStarter(url)();

        expect(created.mock.calls as unknown[]).toEqual([
            [url.href, { type: 'module' }],
            [{ trusted: url.href }, { type: 'module' }],
        ]);
    } finally {
        created.mockRestore();
    }
});
