import { CanceledError } from '#contract/reply';
import { expect, test } from 'bun:test';
import { LoadError } from './loading';
import { createPartQueue } from './part-queue';
import { InThreadPartWorker } from './part-testing';
import type { LoadReader } from './part-worker';

const hung = new Promise<never>(() => {});

// runs a part by its first byte: 0 crashes, 1 never ends and any other byte is the result after a turn of the message
// loop
async function runPart([first]: Uint8Array): Promise<number> {
    if (first === 0) {
        throw new Error('Out of bounds memory access');
    }

    return first === 1 ? hung : Bun.sleep(1).then(() => first);
}

// creates a queue whose workers load with `load`, with the workers that the queue started and the first byte of each
// part that they got
function createQueue(load: LoadReader = async () => runPart, timeLimitMs = 1000) {
    const workers: InThreadPartWorker[] = [];
    const queue = createPartQueue<number>(
        () => {
            const worker = new InThreadPartWorker(load);
            workers.push(worker);

            return worker as unknown as Worker;
        },
        'its reader',
        'Text',
        timeLimitMs,
    );

    return {
        ...queue,
        run: (owner: unknown, ...bytes: number[]) => queue.run(Uint8Array.from(bytes), owner),
        workers,
        listReceived: () => workers.map(({ received }) => received.map(([first]) => first)),
        countRunning: () => workers.filter(({ isStopped }) => !isStopped).length,
    };
}

test('part queue runs 1 part at a time in 1 worker, which stops with the last result', async () => {
    const { run, workers, listReceived, countRunning } = createQueue();
    const first = run('a', 2);
    const second = run('b', 3);

    expect(await first).toEqual({ result: 2 });
    expect(listReceived()).toEqual([[2, 3]]);
    expect(countRunning()).toBe(1);

    expect(await second).toEqual({ result: 3 });
    expect(workers).toHaveLength(1);
    expect(countRunning()).toBe(0);
});

test("part queue doesn't send a part before the part before it ends", async () => {
    const { run, drop, listReceived } = createQueue();
    void run('a', 1).catch(() => {});
    const second = run('b', 2);
    await Bun.sleep(20);

    expect(listReceived()).toEqual([[1]]);

    drop('a');
    expect(await second).toEqual({ result: 2 });
});

test('part queue starts its worker with the first part and a new worker with a part after the last result', async () => {
    const { run, workers, countRunning } = createQueue();

    expect(workers).toHaveLength(0);
    expect(await run('a', 2)).toEqual({ result: 2 });
    expect(await run('a', 3)).toEqual({ result: 3 });
    expect(workers).toHaveLength(2);
    expect(countRunning()).toBe(0);
});

test('part queue runs the smaller waiting parts first and parts of the same size in their order', async () => {
    const { run, listReceived } = createQueue();
    await Promise.all([run('a', 2, 0, 0, 0), run('a', 3, 0, 0), run('a', 4), run('a', 5, 0), run('a', 6)]);

    expect(listReceived()).toEqual([[2, 4, 6, 5, 3]]);
});

test('part queue runs the next part in a new worker after a part crashed the worker', async () => {
    const { run, listReceived, countRunning } = createQueue();

    expect(await Promise.all([run('a', 0), run('a', 2)])).toEqual([{ stopped: 'crash' }, { result: 2 }]);
    expect(listReceived()).toEqual([[0], [2]]);
    expect(countRunning()).toBe(0);

    expect(await run('a', 0)).toEqual({ stopped: 'crash' });
    expect(countRunning()).toBe(0);
});

test("part queue takes an error event of the running worker as a crash and keeps the event from the engine's worker", async () => {
    const { run, workers, countRunning } = createQueue();
    const crashed = run('a', 1);
    const next = run('a', 2);
    await Bun.sleep(20);
    const event = new ErrorEvent('error', { message: 'Out of memory', cancelable: true });
    workers[0].dispatchEvent(event);

    expect(await crashed).toEqual({ stopped: 'crash' });
    expect(event.defaultPrevented).toBe(true);
    expect(await next).toEqual({ result: 2 });
    expect(countRunning()).toBe(0);
});

test('part queue stops a part that runs longer than the time limit and runs the next part in a new worker', async () => {
    const { run, listReceived, countRunning } = createQueue(undefined, 20);

    expect(await Promise.all([run('a', 1), run('a', 2)])).toEqual([{ stopped: 'timeLimit' }, { result: 2 }]);
    expect(listReceived()).toEqual([[1], [2]]);
    expect(countRunning()).toBe(0);

    expect(await run('a', 1)).toEqual({ stopped: 'timeLimit' });
    expect(countRunning()).toBe(0);
});

test("part queue doesn't count the worker's load or the wait for other parts toward a part's time limit", async () => {
    const { run } = createQueue(async () => {
        await Bun.sleep(300);

        return async ([first]) => Bun.sleep(100).then(() => first);
    }, 200);

    expect(await Promise.all([run('a', 2), run('a', 3), run('a', 4)])).toEqual([{ result: 2 }, { result: 3 }, { result: 4 }]);
});

test("part queue drops an owner's waiting and running parts and runs the other parts", async () => {
    const { run, drop, listReceived, countRunning } = createQueue();
    const dropped = [run('a', 1), run('a', 2)];
    const other = run('b', 3);
    await Bun.sleep(20);
    drop('a');

    for (const part of dropped) {
        await expect(part).rejects.toBeInstanceOf(CanceledError);
    }
    expect(await other).toEqual({ result: 3 });
    expect(listReceived()).toEqual([[1], [3]]);
    expect(countRunning()).toBe(0);
});

test("part queue ends an owner's waiting and running parts at the owner's time limit and runs the other parts", async () => {
    const { run, expire, listReceived, countRunning } = createQueue();
    const expired = [run('a', 1), run('a', 2)];
    const other = run('b', 3);
    await Bun.sleep(20);
    expire('a');

    expect(await Promise.all(expired)).toEqual([{ stopped: 'timeLimit' }, { stopped: 'timeLimit' }]);
    expect(await other).toEqual({ result: 3 });
    expect(listReceived()).toEqual([[1], [3]]);
    expect(countRunning()).toBe(0);
});

test('part queue keeps the running part when it drops the waiting parts of another owner', async () => {
    const { run, drop, workers, listReceived } = createQueue();
    const running = run('a', 2);
    const dropped = run('b', 3);
    drop('b');
    drop('c');

    await expect(dropped).rejects.toBeInstanceOf(CanceledError);
    expect(await running).toEqual({ result: 2 });
    expect(workers).toHaveLength(1);
    expect(listReceived()).toEqual([[2]]);
});

for (const { moment, waitMs } of [{ moment: 'while the worker loads', waitMs: 0 }, { moment: 'while the part runs', waitMs: 20 }]) {
    test(`part queue doesn't leave a worker running when it drops its last part ${moment}`, async () => {
        const { run, drop, workers, countRunning } = createQueue();
        const dropped = run('a', 1);
        await Bun.sleep(waitMs);
        drop('a');

        await expect(dropped).rejects.toBeInstanceOf(CanceledError);
        expect(workers).toHaveLength(1);
        expect(countRunning()).toBe(0);
    });
}

test("part queue rejects the waiting parts with a load error when the worker's library doesn't load and then loads it again", async () => {
    let loads = 0;
    const { run, workers, countRunning } = createQueue(async () => {
        loads++;
        if (loads === 1) {
            throw new Error('Failed to fetch');
        }

        return runPart;
    });
    const failed = await Promise.allSettled([run('a', 2), run('b', 3)]);
    const error = new LoadError("The Text engine couldn't load its reader: Failed to fetch");

    expect(failed).toEqual([{ status: 'rejected', reason: error }, { status: 'rejected', reason: error }]);
    expect(failed.every(result => result.status === 'rejected' && result.reason instanceof LoadError)).toBe(true);
    expect([workers.length, countRunning()]).toEqual([1, 0]);

    expect(await run('a', 2)).toEqual({ result: 2 });
    expect([workers.length, countRunning()]).toEqual([2, 0]);
});

test("part queue rejects with a load error when the worker's script doesn't load", async () => {
    const { run, workers, countRunning } = createQueue(() => hung);
    const failed = run('a', 2);
    workers[0].dispatchEvent(new Event('error'));

    await expect(failed).rejects.toEqual(new LoadError("The Text engine couldn't load its reader: The connection may be lost."));
    expect(countRunning()).toBe(0);
});

test("part queue rejects with a load error when the worker throws before its library loads or when the browser doesn't have a worker", async () => {
    const { run, workers, countRunning } = createQueue(() => hung);
    const failed = run('a', 2);
    workers[0].dispatchEvent(new ErrorEvent('error', { message: 'Unexpected token' }));

    await expect(failed).rejects.toEqual(new LoadError("The Text engine couldn't load its reader: Unexpected token"));
    expect(countRunning()).toBe(0);

    const startMissing = () => {
        throw new ReferenceError('Worker is not defined');
    };
    const missing = createPartQueue(startMissing, 'its reader', 'Text', 1000).run(Uint8Array.of(2), 'a');

    await expect(missing).rejects.toEqual(new LoadError("The Text engine couldn't load its reader: Worker is not defined"));
});

test('part queue ignores the messages and errors of a worker that it stopped', async () => {
    const { run, drop, workers } = createQueue();
    void run('a', 1).catch(() => {});
    await Bun.sleep(20);
    drop('a');
    const next = run('b', 2);
    workers[0].send({ result: 9 });
    workers[0].dispatchEvent(new ErrorEvent('error', { message: 'late' }));

    expect(await next).toEqual({ result: 2 });
    expect(workers).toHaveLength(2);
});

test('part queue rejects the waiting parts with a load error when the worker after a crash fails to load', async () => {
    let loads = 0;
    const { run, workers, countRunning } = createQueue(async () => {
        loads++;
        if (loads === 2) {
            throw new Error('Failed to fetch');
        }

        return runPart;
    });
    const crashed = run('a', 0);
    const failed = Promise.allSettled([run('a', 2), run('b', 3)]);
    const error = new LoadError("The Text engine couldn't load its reader: Failed to fetch");

    expect(await crashed).toEqual({ stopped: 'crash' });
    expect(await failed).toEqual([{ status: 'rejected', reason: error }, { status: 'rejected', reason: error }]);
    expect([workers.length, countRunning()]).toEqual([2, 0]);

    expect(await run('a', 2)).toEqual({ result: 2 });
    expect(countRunning()).toBe(0);
});

test('part queue runs the parts of the other owners in a new worker when it drops the running part while the worker loads', async () => {
    const { run, drop, listReceived, countRunning } = createQueue();
    const dropped = run('a', 1);
    const others = [run('b', 2), run('c', 3)];
    drop('a');
    drop('a');

    await expect(dropped).rejects.toBeInstanceOf(CanceledError);
    expect(await Promise.all(others)).toEqual([{ result: 2 }, { result: 3 }]);
    expect(listReceived()).toEqual([[], [2, 3]]);
    expect(countRunning()).toBe(0);
});

test('part queue runs the next parts after an error outside of the reader and a loop without an end in a worker with its own thread', async () => {
    // runs a part by its first byte: 0 throws in a later turn, 1 blocks the thread forever and any other byte is the
    // result
    const source = `
        import { serveParts } from ${JSON.stringify(new URL('part-worker.ts', import.meta.url).href)};

        void serveParts(self, async () => ([first]) => {
            if (first === 0) {
                setTimeout(() => {
                    throw new Error('Out of bounds memory access');
                });

                return new Promise(() => {});
            }

            while (first === 1) {}

            return first;
        });
    `;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const queue = createPartQueue<number>(() => new Worker(url, { type: 'module' }), 'its reader', 'Text', 500);

    try {
        const outcomes = await Promise.all([0, 2, 1, 3].map(first => queue.run(Uint8Array.of(first), 'a')));

        expect(outcomes).toEqual([{ stopped: 'crash' }, { result: 2 }, { stopped: 'timeLimit' }, { result: 3 }]);
    } finally {
        URL.revokeObjectURL(url);
    }
});
