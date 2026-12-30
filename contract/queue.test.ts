import { expect, test } from 'bun:test';
import type { Engine } from './engine';
import { InThreadWorker } from './in-thread-worker';
import { BrokenWorker, connect, crashOn, file, handleCalls, hangOn, hung, refuseAgain, useQueueWorkers, useWorker } from './queue-testing';
import { EngineError, failed, ok } from './reply';

const notLoadedText = "The engine didn't load. The connection may be lost.";
const quiet = { shout: false };
const shouting = { shout: true };

useQueueWorkers();

test('engine opens files under ids that count up from 1 and sends each id to the worker', async () => {
    const engine = connect();

    expect(await engine.open('a.dll', file)).toBe(1);
    expect(await engine.open('b.dll', file)).toBe(2);
    expect(InThreadWorker.created[0].received).toEqual([
        { method: 'open', args: [1, 'a.dll', file] },
        { method: 'open', args: [2, 'b.dll', file] },
    ]);
});

test('engine returns the value of a reply and throws the error text of a failed reply as an engine error', async () => {
    handleCalls(method => (method === 'claims' ? ok(true) : failed("a.dll isn't an assembly.")));
    const engine = connect();

    expect(await engine.claims('a.dll', file)).toBe(true);
    await expect(engine.open('a.dll', file)).rejects.toThrow(new EngineError("a.dll isn't an assembly."));
});

test('engine rejects a reply whose value breaks the contract', async () => {
    handleCalls(method => (method === 'describe' ? ok({ text: 3 }) : undefined));
    const engine = connect();

    const error = await engine.describe('|T:Shape', 'csharp').catch(error => error);

    expect(error).toEqual(new Error("the reply of describe has a text that isn't a string"));
    expect(error).not.toBeInstanceOf(EngineError);
});

test('engine sends nothing to a new worker before the worker is ready', async () => {
    const engine = connect();

    const claimed = engine.claims('a.dll', file);
    const receivedBeforeReady = [...InThreadWorker.created[0].received];
    await claimed;

    expect(receivedBeforeReady).toEqual([]);
    expect(InThreadWorker.created[0].calls).toEqual([['claims', 'a.dll']]);
});

test('engine rejects a call that crashes the worker and opens its file again for the next call', async () => {
    crashOn('read');
    const engine = connect();

    const fileId = await engine.open('a.dll', file);
    const error = await engine.read(fileId, 1, 'csharp').catch(error => error);
    await engine.list(fileId);

    expect(error.message).toBe('Maximum call stack size exceeded.');
    expect(error).not.toBeInstanceOf(EngineError);
    expect(InThreadWorker.created[0].isStopped).toBe(true);
    expect(InThreadWorker.created[1].calls).toEqual([['open', 1], ['list', 1]]);
});

test('engine rejects a call whose worker fails with an empty text', async () => {
    handleCalls(() => {
        throw new Error('');
    });
    const engine = connect();

    await expect(engine.claims('a.dll', file)).rejects.toThrow();
});

test("engine rejects a call whose worker sends a message that the page can't read", async () => {
    hangOn('claims');
    const engine = connect();

    const claimed = engine.claims('a.dll', file);
    await Bun.sleep(5);
    InThreadWorker.created[0].dispatchEvent(new MessageEvent('messageerror'));

    await expect(claimed).rejects.toThrow("the page couldn't read a message of the worker");
    expect(InThreadWorker.created[0].isStopped).toBe(true);
});

test('engine rejects every queued call when the worker fails before it is ready and starts a new worker for the next call', async () => {
    const engine = connect();

    const calls = [engine.claims('a.dll', file), engine.claims('b.dll', file)];
    InThreadWorker.created[0].dispatchEvent(new ErrorEvent('error', { message: 'Uncaught Error: The script failed.' }));
    const errors = await Promise.all(calls.map(queued => queued.catch(error => error)));
    await engine.claims('a.dll', file);

    expect(errors.map(error => error.message)).toEqual(['Uncaught Error: The script failed.', 'Uncaught Error: The script failed.']);
    expect(errors[0]).not.toBeInstanceOf(EngineError);
    expect(InThreadWorker.created[0].received).toEqual([]);
    expect(InThreadWorker.created[1].calls).toEqual([['claims', 'a.dll']]);
});

test("engine rejects every queued call with a text for the user when its worker doesn't load and starts a new one for the next call", async () => {
    const engine = connect();

    const calls = [engine.claims('a.dll', file), engine.claims('b.dll', file)];
    InThreadWorker.created[0].dispatchEvent(new Event('error'));
    const errors = await Promise.all(calls.map(queued => queued.catch(error => error)));
    await engine.claims('a.dll', file);

    expect(errors.map(error => error.message)).toEqual([notLoadedText, notLoadedText]);
    expect(errors[0]).toBeInstanceOf(EngineError);
    expect(InThreadWorker.created[0].received).toEqual([]);
    expect(InThreadWorker.created[1].calls).toEqual([['claims', 'a.dll']]);
});

test("engine rejects a call with a text for the user when the worker's error has an empty message before the worker is ready", async () => {
    const engine = connect();

    const claimed = engine.claims('a.dll', file).catch(error => error);
    InThreadWorker.created[0].dispatchEvent(new ErrorEvent('error', { message: '' }));
    const error = await claimed;

    expect(error.message).toBe(notLoadedText);
    expect(error).toBeInstanceOf(EngineError);
});

test("engine rejects a call with a crash when a ready worker's error doesn't have a message", async () => {
    hangOn('claims');
    const engine = connect();

    const claimed = engine.claims('a.dll', file).catch(error => error);
    await Bun.sleep(5);
    InThreadWorker.created[0].dispatchEvent(new Event('error'));
    const error = await claimed;

    expect(error.message).toBe('');
    expect(error).not.toBeInstanceOf(EngineError);
});

test("engine rejects a queued call with a crash when the page can't read a message before the worker is ready", async () => {
    const engine = connect();

    const claimed = engine.claims('a.dll', file).catch(error => error);
    InThreadWorker.created[0].dispatchEvent(new MessageEvent('messageerror'));
    const error = await claimed;

    expect(error.message).toBe("the page couldn't read a message of the worker");
    expect(error).not.toBeInstanceOf(EngineError);
});

test('engine resolves a queued close and forgets the file when the worker fails before it is ready', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    const listed = engine.list(1).catch(error => error.message);
    const closed = engine.close(1);
    InThreadWorker.created[1].dispatchEvent(new ErrorEvent('error', { message: 'Uncaught Error: The script failed.' }));

    expect(await listed).toBe('Uncaught Error: The script failed.');
    expect(await closed).toBeUndefined();
    await expect(engine.list(1)).rejects.toThrow("The worker doesn't have the file 1.");
});

test('engine resolves a close that crashes the worker', async () => {
    crashOn('close');
    const engine = connect();

    await engine.open('a.dll', file);

    expect(await engine.close(1)).toBeUndefined();
});

test('engine drops a call whose worker fails to start', async () => {
    useWorker(BrokenWorker);
    const engine = connect();

    await expect(engine.open('a.dll', file)).rejects.toThrow("The browser can't start a worker.");
    useWorker(InThreadWorker);
    await engine.claims('b.dll', file);

    expect(InThreadWorker.created[0].calls).toEqual([['claims', 'b.dll']]);
});

test('engine rejects the queued calls when the next worker fails to start after a crash', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    const crashed = engine.read(1, 1, 'csharp').catch(() => {});
    const queued = engine.list(1);
    useWorker(BrokenWorker);
    await crashed;

    await expect(queued).rejects.toThrow("The browser can't start a worker.");
});

test('engine ignores the messages and errors of a worker that it stopped', async () => {
    handleCalls(method => (method === 'read' ? hung : ok('1:1')));
    const engine = connect({ timeLimitMs: 20 });

    await expect(engine.read(1, 1, 'csharp')).rejects.toThrow('longer than 0.02 seconds');
    const resolved = engine.resolve('|T:Shape');
    const [stopped] = InThreadWorker.created;
    stopped.send({ ready: true });
    stopped.send({ reply: ok('1:2') });
    stopped.dispatchEvent(new ErrorEvent('error', { message: 'The stopped worker failed.' }));

    expect(await resolved).toBe('1:1');
});

test('engine opens only the file of a call again in a new worker, with its provided files in order', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.provide(1, 'a.pdb', file);
    await engine.provide(1, 'a.xml', file);
    await engine.read(2, 1, 'csharp').catch(() => {});
    await engine.list(1);
    await engine.list(1);

    const sent = InThreadWorker.created[1].received
        .filter(request => 'method' in request)
        .map(({ method, args }) => [method, ...args.slice(0, 2)]);

    expect(sent).toEqual([
        ['open', 1, 'a.dll'],
        ['provide', 1, 'a.pdb'],
        ['provide', 1, 'a.xml'],
        ['list', 1],
        ['list', 1],
    ]);
});

test("engine doesn't send a refused open or provide to a new worker", async () => {
    handleCalls((method, [fileId, name]) => {
        if (method === 'read') {
            throw new Error('Maximum call stack size exceeded.');
        }

        return fileId === 2 || name === 'a.pdb' ? failed("The file isn't readable.") : undefined;
    });
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file).catch(() => {});
    await engine.provide(1, 'a.pdb', file).catch(() => {});
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.resolve('|T:Shape');

    expect(InThreadWorker.created[1].calls).toEqual([['open', 1], ['resolve', '|T:Shape']]);
});

test('engine opens the file of a target again in a new worker and every open file for a target outside the open files', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.open('c.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.describe('2:2000004', 'csharp');
    await engine.resolve('|T:Shape');

    expect(InThreadWorker.created[1].calls).toEqual([
        ['open', 2],
        ['describe', '2:2000004'],
        ['open', 1],
        ['open', 3],
        ['resolve', '|T:Shape'],
    ]);
});

test('engine opens no file again in a new worker for a call with the file id 0', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(0).catch(() => {});

    expect(InThreadWorker.created[1].calls).toEqual([['list', 0]]);
});

test('engine opens every file again in a new worker before a call when the files depend on each other', async () => {
    crashOn('read');
    const engine = connect({ hasLinkedFiles: true });

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(2);

    expect(InThreadWorker.created[1].calls).toEqual([['open', 1], ['open', 2], ['list', 2]]);
});

test('engine checks a file in a new worker without opening the other files again', async () => {
    crashOn('read');
    const engine = connect({ hasLinkedFiles: true });

    await engine.open('a.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.claims('b.dll', file);

    expect(InThreadWorker.created[1].calls).toEqual([['claims', 'b.dll']]);
});

test('engine rejects the calls for a file that a new worker refuses to open again and keeps the other files', async () => {
    refuseAgain(1);
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.provide(1, 'a.pdb', file);
    await engine.read(2, 1, 'csharp').catch(() => {});
    await engine.list(2);
    const error = await engine.list(1).catch(error => error);

    expect(error).toBeInstanceOf(EngineError);
    expect(error.message).toBe("The engine couldn't open a.dll again after a restart.");
    expect(error.cause.message).toBe("The file isn't readable.");
    await expect(engine.list(1)).rejects.toThrow("The engine couldn't open a.dll again after a restart.");
    expect(InThreadWorker.created[1].calls).toEqual([['open', 2], ['list', 2], ['open', 1]]);
});

test('engine keeps the error of each file that a new worker refuses to open again', async () => {
    refuseAgain(1, 2);
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.open('c.dll', file);
    await engine.read(3, 1, 'csharp').catch(() => {});
    await engine.list(3);

    await expect(engine.list(1)).rejects.toThrow("The engine couldn't open a.dll again after a restart.");
    await expect(engine.list(2)).rejects.toThrow("The engine couldn't open b.dll again after a restart.");
    await expect(engine.list(1)).rejects.toThrow("The engine couldn't open a.dll again after a restart.");
});

test('engine loses a file whose open crashes a new worker and opens the other files once in the next worker', async () => {
    handleCalls((method, [fileId], worker) => {
        if (method === 'read' || (worker === 1 && method === 'open' && fileId === 1)) {
            throw new Error('The worker ran out of memory.');
        }

        return undefined;
    });
    const engine = connect({ hasLinkedFiles: true });

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(2);
    const error = await engine.list(1).catch(error => error);

    expect(error.message).toBe("The engine couldn't open a.dll again after a restart.");
    expect(error.cause.message).toBe('The worker ran out of memory.');
    expect(InThreadWorker.created).toHaveLength(3);
    expect(InThreadWorker.created[2].calls).toEqual([['open', 2], ['list', 2]]);
});

test('engine keeps a file whose setup is queued when the worker crashes and the next worker fails to start', async () => {
    handleCalls((method, [fileId], worker) => {
        if (method === 'read' || (worker === 1 && method === 'open' && fileId === 1)) {
            throw new Error('The worker ran out of memory.');
        }

        return undefined;
    });
    const engine = connect({ hasLinkedFiles: true });

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    const listed = engine.list(2).catch(error => error.message);
    useWorker(BrokenWorker);

    expect(await listed).toBe("The browser can't start a worker.");
    useWorker(InThreadWorker);
    await engine.list(2);
    expect(InThreadWorker.created[2].calls).toEqual([['open', 2], ['list', 2]]);
});

test('engine stops the worker that loses the last open file and rejects the next call for the file without a worker', async () => {
    refuseAgain(1);
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(1).catch(() => {});
    const isStopped = InThreadWorker.created[1].isStopped;
    await engine.list(1).catch(() => {});

    expect(isStopped).toBe(true);
    expect(InThreadWorker.created).toHaveLength(2);
});

test('engine closes a lost file without a call to the worker and forgets that the file is lost', async () => {
    refuseAgain(1);
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.read(2, 1, 'csharp').catch(() => {});
    await engine.list(2);
    await engine.list(1).catch(() => {});
    await engine.close(1);

    expect(InThreadWorker.created[1].calls).toEqual([['open', 2], ['list', 2], ['open', 1]]);
    await expect(engine.list(1)).rejects.toThrow("The worker doesn't have the file 1.");
});

test('engine closes a file without a call to the worker when the current worker never opened the file', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(2);
    await engine.close(1);

    expect(InThreadWorker.created[1].calls).toEqual([['open', 2], ['list', 2]]);
    await expect(engine.list(1)).rejects.toThrow(new EngineError("The worker doesn't have the file 1."));
});

test('engine closes a file without a worker after the worker of the file crashed', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await Bun.sleep(5);
    await engine.close(1);

    expect(InThreadWorker.created).toHaveLength(1);
});

test('engine closes 100000 files in a row that no worker opened', async () => {
    const engine = connect();

    const claimed = engine.claims('a.dll', file);
    const closed = Array.from({ length: 100_000 }, (_, index) => engine.close(index + 1));
    await Promise.all([claimed, ...closed]);

    expect(InThreadWorker.created[0].calls).toEqual([['claims', 'a.dll']]);
});

test('engine runs the calls queued before a close against the file in a new worker', async () => {
    hangOn('read');
    const engine = connect({ timeLimitMs: 20 });

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    const stopped = engine.read(1, 1, 'csharp').catch(() => {});
    await Promise.all([stopped, engine.list(1), engine.close(1)]);

    expect(InThreadWorker.created[1].calls).toEqual([['open', 1], ['list', 1], ['close', 1]]);
});

test('engine stops the worker after the last open file is closed and starts a new worker for the next file', async () => {
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.close(1);
    const stoppedAfterFirst = InThreadWorker.created[0].isStopped;
    await engine.close(2);
    await Bun.sleep(5);

    expect(stoppedAfterFirst).toBe(false);
    expect(InThreadWorker.created[0].isStopped).toBe(true);
    expect(InThreadWorker.created).toHaveLength(1);
    expect(await engine.open('c.dll', file)).toBe(3);
    expect(InThreadWorker.created[1].calls).toEqual([['open', 3]]);
});

test('engine keeps the worker after the last close when another call is queued', async () => {
    const engine = connect();

    await engine.open('a.dll', file);
    await Promise.all([engine.close(1), engine.open('b.dll', file)]);

    expect(InThreadWorker.created).toHaveLength(1);
    expect(InThreadWorker.created[0].calls).toEqual([['open', 1], ['close', 1], ['open', 2]]);
});

// makes a call twice that stops the worker each time and returns the error of the second stop
async function stopTwice(call: () => Promise<unknown>): Promise<unknown> {
    await call().catch(() => {});

    return call().catch(error => error);
}

// cancels a read as soon as the worker gets it and waits for the new worker after the hung read
async function cancelHungRead(engine: Engine, key: number) {
    const controller = new AbortController();
    handleCalls(method => {
        if (method !== 'read') {
            return undefined;
        }

        controller.abort();

        return hung;
    });

    await engine.read(1, key, 'csharp', controller.signal).catch(() => {});
    await engine.list(1);
}

function countSent(method: string): number {
    return InThreadWorker.created.flatMap(worker => worker.calls).filter(([sent]) => sent === method).length;
}

test('engine rejects a call at once that stopped the worker twice and keeps the worker for the other calls', async () => {
    handleCalls((method, [, key, view]) => {
        if (method === 'read' && key === 7 && view === 'csharp') {
            throw new Error('Maximum call stack size exceeded.');
        }

        return undefined;
    });
    const engine = connect();

    const fileId = await engine.open('a.dll', file);
    const lastStop = await stopTwice(() => engine.read(fileId, 7, 'csharp'));
    await engine.list(fileId);
    const error = await engine.read(fileId, 7, 'csharp').catch(error => error);
    await engine.list(fileId);
    await engine.read(fileId, 8, 'csharp');
    await engine.read(fileId, 7, 'il');

    expect(InThreadWorker.created).toHaveLength(3);
    expect(InThreadWorker.created[2].calls).toEqual([['open', 1], ['list', 1], ['list', 1], ['read', 1], ['read', 1]]);
    expect(error).toBe(lastStop);
    expect(error.message).toBe('Maximum call stack size exceeded.');
    expect(error).not.toBeInstanceOf(EngineError);
});

test.each<[string, (engine: Engine) => Promise<unknown>]>([
    ['open', engine => engine.open('c.dll', file)],
    ['provide', engine => engine.provide(1, 'a.xml', file)],
    ['close', engine => engine.close(2)],
    ['configure', engine => engine.configure(shouting)],
])("engine tries a call again after the page's %s and not after a new worker's setup", async (_, changeFiles) => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.provide(1, 'a.pdb', file);
    await stopTwice(() => engine.read(1, 1, 'csharp'));
    await engine.list(1);
    await engine.read(1, 1, 'csharp').catch(() => {});
    const sentBefore = countSent('read');
    await changeFiles(engine);
    await engine.read(1, 1, 'csharp').catch(() => {});

    expect(sentBefore).toBe(2);
    expect(countSent('read')).toBe(3);
});

test.each<[refused: keyof Engine, call: (engine: Engine) => Promise<unknown>]>([
    ['provide', engine => engine.provide(1, 'a.pdb', file)],
    ['configure', engine => engine.configure(shouting)],
])("engine doesn't try a call again that stopped the worker twice after a refused %s", async (refused, call) => {
    handleCalls(method => {
        if (method === 'read') {
            throw new Error('Maximum call stack size exceeded.');
        }

        return method === refused ? failed("The engine can't use it.") : undefined;
    });
    const engine = connect();

    await engine.open('a.dll', file);
    await stopTwice(() => engine.read(1, 1, 'csharp'));
    await engine.list(1);
    await call(engine).catch(() => {});
    await engine.read(1, 1, 'csharp').catch(() => {});

    expect(countSent('read')).toBe(2);
});

test('engine rejects a queued call when the same call before it stops the worker the second time', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    const reads = Array.from({ length: 4 }, () => engine.read(1, 1, 'csharp').catch(error => error.message));

    expect(await Promise.all(reads)).toEqual(Array(4).fill('Maximum call stack size exceeded.'));
    expect(countSent('read')).toBe(2);
});

test("engine rejects a describe that stopped the worker twice beside a read and doesn't count the stops for the read", async () => {
    const emptyDocument = { text: '', tokens: new Int32Array(), targets: [], locals: [] };
    handleCalls(method => {
        if (method === 'describe') {
            throw new Error('Maximum call stack size exceeded.');
        }

        return method === 'read' ? Bun.sleep(20).then(() => ok(emptyDocument)) : undefined;
    });
    const engine = connect({ repliesDuringReads: true });

    const fileId = await engine.open('a.wasm', file);
    const rounds: string[][] = [];
    for (let round = 0; round < 3; round++) {
        const read = engine.read(fileId, 1, 'wat').then(() => 'replied', () => 'crashed');
        const described = engine.describe(`${fileId}:1`, 'wat').then(() => 'replied', () => 'crashed');
        rounds.push(await Promise.all([read, described]));
    }

    expect(rounds).toEqual([['crashed', 'crashed'], ['crashed', 'crashed'], ['replied', 'crashed']]);
});

test('engine rejects a call at once that ran longer than the time limit twice, also when the page canceled the call', async () => {
    hangOn('read');
    const engine = connect({ timeLimitMs: 50 });

    await engine.open('a.dll', file);
    await stopTwice(() => engine.read(1, 1, 'csharp'));
    const error = await engine.read(1, 1, 'csharp').catch(error => error);
    await stopTwice(() => cancelHungRead(engine, 2));
    await engine.read(1, 2, 'csharp').catch(() => {});

    expect(error).toEqual(new EngineError('The call ran longer than 0.05 seconds, so the page stopped the engine.'));
    expect(error).toBeInstanceOf(EngineError);
    expect(countSent('read')).toBe(4);
});

test("engine doesn't count the stops of a canceled call past the cancel limit", async () => {
    const engine = connect({ timeLimitMs: 200, cancelLimitMs: 5 });

    await engine.open('a.dll', file);
    await stopTwice(() => cancelHungRead(engine, 1));
    await engine.read(1, 1, 'csharp').catch(() => {});

    expect(InThreadWorker.created).toHaveLength(3);
    expect(countSent('read')).toBe(3);
});

test('engine rejects a call that stopped the worker twice with the error of its lost file', async () => {
    handleCalls((method, _, worker) => {
        if (method === 'read') {
            throw new Error('Maximum call stack size exceeded.');
        }

        return method === 'open' && worker === 2 ? failed("The file isn't readable.") : undefined;
    });
    const engine = connect();

    await engine.open('a.dll', file);
    await stopTwice(() => engine.read(1, 1, 'csharp'));
    await engine.list(1).catch(() => {});

    await expect(engine.read(1, 1, 'csharp')).rejects.toThrow("The engine couldn't open a.dll again after a restart.");
    expect(await engine.close(1)).toBeUndefined();
});

test('a new worker gets the last settings before it opens a file again', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.configure(quiet);
    await engine.configure(shouting);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(1);
    await engine.list(1);

    expect(InThreadWorker.created[1].calls).toEqual([['configure', shouting], ['open', 1], ['list', 1], ['list', 1]]);
});

test("configure without a worker doesn't start one", async () => {
    const engine = connect();

    await engine.configure(shouting);

    expect(InThreadWorker.created).toHaveLength(0);
});

test('a new worker gets the settings before it checks a file', async () => {
    const engine = connect();

    await engine.configure(shouting);
    await engine.claims('a.dll', file);
    await engine.claims('b.dll', file);

    expect(InThreadWorker.created.map(worker => worker.calls)).toEqual([
        [['configure', shouting], ['claims', 'a.dll']],
        [['configure', shouting], ['claims', 'b.dll']],
    ]);
});

test('a configure between queued calls only changes the settings of the calls after it in a new worker', async () => {
    crashOn('read');
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.configure(quiet);
    const crashed = engine.read(1, 1, 'csharp').catch(() => {});
    await Promise.all([crashed, engine.list(1), engine.configure(shouting), engine.listStrings(1)]);

    expect(InThreadWorker.created[1].calls).toEqual([
        ['configure', quiet],
        ['open', 1],
        ['list', 1],
        ['configure', shouting],
        ['listStrings', 1],
    ]);
});

test('a describe behind a configure waits for the configure when the engine replies during reads', async () => {
    const emptyDocument = { text: '', tokens: new Int32Array(), targets: [], locals: [] };
    handleCalls(method => (method === 'read' ? Bun.sleep(20).then(() => ok(emptyDocument)) : undefined));
    const engine = connect({ repliesDuringReads: true });

    await engine.open('a.wasm', file);
    await Promise.all([
        engine.read(1, 1, 'wat'),
        engine.describe('1:1', 'wat'),
        engine.configure(shouting),
        engine.describe('1:2', 'wat'),
    ]);

    expect(InThreadWorker.created[0].calls).toEqual([
        ['open', 1],
        ['read', 1],
        ['describe', '1:1'],
        ['configure', shouting],
        ['describe', '1:2'],
    ]);
});

test.each<[string, () => Promise<never>]>([
    ['crash', () => Promise.reject(new Error('Maximum call stack size exceeded.'))],
    ['hang', () => hung],
])('engine drops settings that %s a new worker and runs the waiting call without them', async (_, breakWorker) => {
    handleCalls((method, [first]) => (method === 'configure' && Bun.deepEquals(first, shouting) ? breakWorker() : undefined));
    const engine = connect({ timeLimitMs: 20 });

    await engine.configure(quiet);
    await engine.configure(shouting);
    const fileId = await engine.open('a.dll', file);
    await engine.list(fileId);

    expect(InThreadWorker.created.map(worker => worker.calls)).toEqual([[['configure', shouting]], [['open', 1], ['list', 1]]]);

    await engine.configure(quiet);

    expect(InThreadWorker.created[1].calls.at(-1)).toEqual(['configure', quiet]);
});

test('engine drops settings that a new worker refuses and runs the waiting call without them', async () => {
    handleCalls(method => (method === 'configure' ? failed("The engine doesn't have the setting shout.") : undefined));
    const engine = connect();

    await engine.configure(shouting);
    await engine.open('a.dll', file);

    expect(InThreadWorker.created.map(worker => worker.calls)).toEqual([[['configure', shouting], ['open', 1]]]);
});

test('engine rejects a refused configure and gives a new worker the settings before it', async () => {
    handleCalls((method, [first]) => {
        if (method === 'read') {
            throw new Error('Maximum call stack size exceeded.');
        }

        return Bun.deepEquals(first, shouting) ? failed("The engine doesn't shout.") : undefined;
    });
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.configure(quiet);
    const error = await engine.configure(shouting).catch(error => error);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(1);

    expect(error).toEqual(new EngineError("The engine doesn't shout."));
    expect(error).toBeInstanceOf(EngineError);
    expect(InThreadWorker.created[1].calls).toEqual([['configure', quiet], ['open', 1], ['list', 1]]);
});

test('engine rejects a configure that crashes the worker and gives a new worker the settings before it', async () => {
    handleCalls((method, [first]) => {
        if (method === 'configure' && Bun.deepEquals(first, shouting)) {
            throw new Error('Maximum call stack size exceeded.');
        }

        return undefined;
    });
    const engine = connect();

    await engine.open('a.dll', file);
    await engine.configure(quiet);
    await expect(engine.configure(shouting)).rejects.toThrow('Maximum call stack size exceeded.');
    await engine.list(1);

    expect(InThreadWorker.created[1].calls).toEqual([['configure', quiet], ['open', 1], ['list', 1]]);
});

test("engine keeps the settings of a queued configure when the worker doesn't load", async () => {
    const engine = connect();

    const claimed = engine.claims('a.dll', file).catch(error => error.message);
    const configured = engine.configure(shouting);
    InThreadWorker.created[0].dispatchEvent(new Event('error'));

    expect(await claimed).toBe(notLoadedText);
    expect(await configured).toBeUndefined();
    await engine.claims('a.dll', file);
    expect(InThreadWorker.created[1].calls).toEqual([['configure', shouting], ['claims', 'a.dll']]);
});

test('engine keeps the open files when it drops settings that crash a new worker', async () => {
    handleCalls((method, _, worker) => {
        if (method === 'read' || (method === 'configure' && worker > 0)) {
            throw new Error('Maximum call stack size exceeded.');
        }

        return undefined;
    });
    const engine = connect({ hasLinkedFiles: true });

    await engine.open('a.dll', file);
    await engine.open('b.dll', file);
    await engine.configure(shouting);
    await engine.read(1, 1, 'csharp').catch(() => {});
    await engine.list(2);

    expect(InThreadWorker.created.slice(1).map(worker => worker.calls)).toEqual([
        [['configure', shouting]],
        [['open', 1], ['open', 2], ['list', 2]],
    ]);
});

test('a new worker gets the settings as they were when the page called configure', async () => {
    const engine = connect();
    const values = { order: ['fields', 'methods'] };

    await engine.configure(values);
    values.order.reverse();
    await engine.open('a.dll', file);

    expect(InThreadWorker.created[0].calls).toEqual([['configure', { order: ['fields', 'methods'] }], ['open', 1]]);
});

test("engine rejects settings that the page can't send to a worker and keeps the settings before them", async () => {
    const engine = connect();

    await engine.configure(quiet);
    await expect(engine.configure({ shout: () => true })).rejects.toThrow();
    await engine.open('a.dll', file);

    expect(InThreadWorker.created[0].calls).toEqual([['configure', quiet], ['open', 1]]);
});
