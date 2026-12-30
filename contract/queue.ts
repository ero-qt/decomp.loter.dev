import { parseTarget } from './document';
import type { Engine } from './engine';
import { readReplyValue } from './replies';
import { CanceledError, EngineError, type Reply, unwrap } from './reply';
import type { WorkerMessage, WorkerRequest } from './serve';

/** The limits of an engine's worker and whether the engine's files depend on each other. */
export interface ConnectOptions {
    /** The time in milliseconds that a call may run, a new worker may load or a claimed file may wait for its open. */
    timeLimitMs: number;
    /**
     * The time in milliseconds that a canceled call may keep running while another call waits, after which the worker
     * stops and the waiting calls run in a new worker.
     */
    cancelLimitMs: number;
    /**
     * The size in bytes of the worker's wasm memory above which the worker stops after a call, so the next call starts
     * a new worker with less memory. A worker below twice the memory of its first reply that reports memory keeps
     * running.
     */
    memoryLimitBytes?: number;
    /**
     * Whether a file's results depend on the other open files, like an assembly that references another assembly. A new
     * worker then opens every open file again before the worker's first call.
     */
    hasLinkedFiles?: boolean;
    /** Whether the worker replies to `describe` and `resolve` while a `read` waits. */
    repliesDuringReads?: boolean;
}

interface QueuedCall {
    method: keyof Engine;
    args: unknown[];
    /**
     * The id of the call's file, `'every'` for a target without a file id, like a local or a symbol outside the open
     * files, or `undefined` for a call without a file.
     */
    fileId: number | 'every' | undefined;
    isSetup?: boolean;
    isCanceled?: boolean;
    resolve(reply: Reply<unknown>): void;
    reject(error: unknown): void;
}

interface OpenFile {
    name: string;
    /** The `open` and `provide` calls that a new worker gets again. */
    setup: Pick<QueuedCall, 'method' | 'args'>[];
}

const toleratedMemoryGrowth = 2;
// the calls that go to the worker beside a waiting `read` when the worker replies during reads
const sideMethods: (keyof Engine)[] = ['describe', 'resolve'];
// the calls that the page can send again with the same arguments
const repeatableMethods: (keyof Engine)[] = ['list', 'read', 'describe', 'resolve', 'findReferences', 'listStrings'];
// tries a call again after its first stop because that stop can come from the calls before it, like a worker that ran
// out of memory
const maxStopsPerCall = 2;

function formatCall({ method, args }: QueuedCall): string {
    return JSON.stringify([method, args]);
}

function findFileId(method: keyof Engine, [first]: unknown[]): QueuedCall['fileId'] {
    if (typeof first === 'number') {
        return first;
    }
    if (method === 'claims' || method === 'configure') {
        return undefined;
    }

    const target = parseTarget(String(first));

    return 'fileId' in target ? target.fileId : 'every';
}

/**
 * Returns an engine whose calls run one at a time in a module worker that starts with the first call. A call that
 * crashes the worker or runs longer than the time limit rejects. The calls after that call run in a new worker, which
 * opens a file again under the same id before the first call for that file, so the page's file ids and targets stay
 * valid. A new worker also gets the values of the last `configure` before its first other call. The queue drops values
 * that crash or hang a new worker or that a new worker refuses. The worker stops after a call that leaves neither an
 * open file nor a claimed file. A claimed file only keeps the worker until the time limit. A call whose signal aborts
 * rejects at once with a `CanceledError`. A canceled call that runs past the cancel limit while another call waits
 * stops the worker like a call past the time limit. A call for a listing, a document, a symbol or strings that stopped
 * the worker twice rejects with the error of its last stop without a worker until the page opens, provides or closes a
 * file or changes the settings. Every queued call except `close` and `configure` rejects with an `EngineError` when the
 * worker's script doesn't load. The next call loads the script again.
 */
export function connectEngine(workerUrl: string | URL | TrustedScriptURL, options: ConnectOptions): Engine {
    const queue: QueuedCall[] = [];
    const openFiles = new Map<number, OpenFile>();
    // file id -> the error of a file that a new worker couldn't open again
    const lostFiles = new Map<number, EngineError>();
    const openedFileIds = new Set<number>();
    // the method and arguments of a call that stopped the worker -> how often it did and the error of the last stop
    const stopsByCall = new Map<string, { count: number; lastError: Error }>();
    let nextFileId = 1;
    // the arguments of the last `configure`, which each new worker gets
    let settings: unknown[] | undefined;
    let worker: Worker | undefined;
    let isReady = false;
    let hasSettings = false;
    let runningCall: QueuedCall | undefined;
    // the call that went to the worker beside a waiting `read`, with the id in its request and its reply, which is also
    // the running call while a `configure` waits for the reply
    let sideCall: { call: QueuedCall; id: number } | undefined;
    let nextCallId = 1;
    let timeLimitTimer: ReturnType<typeof setTimeout> | undefined;
    let claimTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelLimitTimer: ReturnType<typeof setTimeout> | undefined;
    let firstMemoryBytes: number | undefined;
    // keeps the worker from a claimed file until the next `open` or the time limit, because a new worker would load the
    // engine again
    let hasClaimedFile = false;

    function start() {
        // casts a trusted URL because TypeScript's `Worker` only takes a string or a `URL`
        const startedWorker = new Worker(workerUrl as string | URL, { type: 'module' });
        worker = startedWorker;
        // limits the time until `ready` because a worker that never gets ready would leave every call pending
        startTimeLimit(seconds => `The engine didn't start within ${seconds}.`);

        // ignores the events of a stopped worker because a browser may deliver the events after the stop
        startedWorker.addEventListener('message', ({ data }: MessageEvent<WorkerMessage>) => {
            if (startedWorker === worker) {
                receive(data);
            }
        });
        startedWorker.addEventListener('error', ({ message }) => {
            if (startedWorker === worker) {
                // takes an error without a message as a script or import that didn't load because Chromium sends a
                // message when the script throws
                const isLoaded = isReady || Boolean(message);
                fail(isLoaded ? new Error(message) : new EngineError("The engine didn't load. The connection may be lost."));
            }
        });
        startedWorker.addEventListener('messageerror', () => {
            if (startedWorker === worker) {
                fail(new Error("the page couldn't read a message of the worker"));
            }
        });
    }

    function startTimeLimit(describe: (seconds: string) => string) {
        const seconds = options.timeLimitMs / 1000;
        const text = describe(`${seconds} ${seconds === 1 ? 'second' : 'seconds'}`);
        timeLimitTimer = setTimeout(() => fail(new EngineError(text)), options.timeLimitMs);
    }

    function claimFile() {
        hasClaimedFile = true;
        clearTimeout(claimTimer);
        claimTimer = setTimeout(() => {
            hasClaimedFile = false;
            sendNext();
        }, options.timeLimitMs);
    }

    function stop() {
        // queues a call that ran beside a read again, so the next worker runs it
        if (sideCall) {
            queue.unshift(sideCall.call);
            sideCall = undefined;
        }

        worker?.terminate();
        worker = undefined;
        isReady = false;
        hasSettings = false;
        openedFileIds.clear();
        firstMemoryBytes = undefined;
        hasClaimedFile = false;
        clearTimeout(claimTimer);
        clearTimeout(timeLimitTimer);
        // drops the queued setup calls because a new worker queues the whole setup of each file that a call needs
        queue.splice(0, queue.length, ...queue.filter(queued => !queued.isSetup));
    }

    function receive(message: WorkerMessage) {
        if ('ready' in message) {
            // ignores a second `ready` because the timer then limits a running call
            if (!isReady) {
                isReady = true;
                clearTimeout(timeLimitTimer);
            }
        } else if ('fatal' in message) {
            fail(new Error(message.fatal));
            return;
        } else if (message.id !== undefined) {
            if (sideCall?.id === message.id) {
                const finished = sideCall.call;
                sideCall = undefined;
                if (runningCall === finished) {
                    finishRunning();
                }

                finished.resolve(message.reply);
            }
        } else {
            const { reply, wasmMemoryBytes = 0 } = message;
            const finished = finishRunning();
            finished?.resolve(reply);
            if (finished?.method === 'open') {
                hasClaimedFile = false;
                clearTimeout(claimTimer);
            } else if (finished?.method === 'claims' && reply.value === true) {
                claimFile();
            }
            // skips a reply without memory, like an engine's `claims` before its runtime loads, because a first memory
            // of 0 would stop the worker after any later call above the limit
            if (!finished?.isSetup && wasmMemoryBytes > 0) {
                firstMemoryBytes ??= wasmMemoryBytes;
                // keeps a worker running below twice the memory of its first reply that reports memory, because a new
                // worker that needs as much memory for the same files would be stopped after every call
                if (wasmMemoryBytes > Math.max(options.memoryLimitBytes ?? Infinity, toleratedMemoryGrowth * firstMemoryBytes)) {
                    stop();
                }
            }
        }

        sendNext();
    }

    function sendNext() {
        while (!runningCall && queue.length > 0) {
            const [next] = queue;
            if (settleWithoutWorker(next)) {
                queue.shift();
            } else if (!worker) {
                try {
                    start();
                } catch (error) {
                    rejectQueue(error);
                }
            } else if (!isReady) {
                return;
            } else if (next.method === 'configure' && sideCall) {
                // runs the side call alone before the `configure` because new values could change its result
                startRunning(sideCall.call);
                startCancelLimit();
            } else if (!queueSetup(next)) {
                queue.shift();
                startRunning(next);
                worker.postMessage({ method: next.method, args: next.args } satisfies WorkerRequest);
            }
        }

        if (!runningCall && openFiles.size === 0 && !hasClaimedFile) {
            stop();
        }

        sendSideCall();
    }

    function startRunning(call: QueuedCall) {
        runningCall = call;
        // starts the time limit when the call runs because the wait in the queue doesn't count
        startTimeLimit(seconds => `The call ran longer than ${seconds}, so the page stopped the engine.`);
    }

    // sends a queued `describe` or `resolve` beside a waiting `read` when the worker replies during reads and already
    // opened the call's files
    function sendSideCall() {
        if (!options.repliesDuringReads || sideCall || runningCall?.method !== 'read' || !worker || !isReady) {
            return;
        }

        // stops at a `configure` because the calls after it run with its values
        const index = queue.findIndex(queued => queued.method === 'configure' || (sideMethods.includes(queued.method) && hasOpenedFiles(queued)));
        if (index >= 0 && queue[index].method !== 'configure') {
            const [call] = queue.splice(index, 1);
            if (settleWithoutWorker(call)) {
                sendSideCall();
                return;
            }

            sideCall = { call, id: nextCallId++ };
            worker.postMessage({ method: call.method, args: call.args, id: sideCall.id } satisfies WorkerRequest);
        }
    }

    function hasOpenedFiles({ fileId }: QueuedCall): boolean {
        if (typeof fileId === 'number' && !options.hasLinkedFiles) {
            return openedFileIds.has(fileId);
        }

        return [...openFiles.keys()].every(id => openedFileIds.has(id));
    }

    function settleWithoutWorker(call: QueuedCall): boolean {
        const { method, fileId, resolve, reject } = call;
        if (method === 'configure') {
            if (!worker) {
                resolve({ value: undefined });
            }

            return !worker;
        }

        const lostError = typeof fileId === 'number' ? lostFiles.get(fileId) : undefined;
        const stops = repeatableMethods.includes(method) ? stopsByCall.get(formatCall(call)) : undefined;
        const error = lostError ?? (stops && stops.count >= maxStopsPerCall ? stops.lastError : undefined);

        if (method === 'close' && typeof fileId === 'number') {
            // only forgets a file when its close is sent because the calls queued before the close still need the file
            openFiles.delete(fileId);
            lostFiles.delete(fileId);
            if (openedFileIds.delete(fileId)) {
                return false;
            }

            resolve({ value: undefined });
        } else if (error) {
            reject(error);
        }

        return method === 'close' || error !== undefined;
    }

    function queueSetup({ method, fileId, isSetup }: QueuedCall): boolean {
        if (isSetup || method === 'configure') {
            return false;
        }
        if (settings && !hasSettings) {
            queue.unshift(createSettingsSetup(settings));

            return true;
        }
        if (fileId === undefined) {
            return false;
        }

        const needsEveryFile = options.hasLinkedFiles || fileId === 'every';
        const neededFiles = [...openFiles].filter(([id]) => (needsEveryFile || id === fileId) && !openedFileIds.has(id));
        queue.unshift(...neededFiles.flatMap(listSetup));

        return neededFiles.length > 0;
    }

    function createSettingsSetup(args: unknown[]): QueuedCall {
        // doesn't try the values again because they would stop every later worker the same way
        function drop() {
            settings = undefined;
        }

        return {
            method: 'configure',
            args,
            fileId: undefined,
            isSetup: true,
            resolve(reply) {
                if (reply.error === undefined) {
                    hasSettings = true;
                } else {
                    drop();
                }
            },
            reject: drop,
        };
    }

    function listSetup([fileId, { name, setup }]: [number, OpenFile]): QueuedCall[] {
        // doesn't try a file again that a new worker can't open, because a later worker would fail the same way
        function lose(cause: unknown) {
            if (openFiles.delete(fileId)) {
                lostFiles.set(fileId, new EngineError(`The engine couldn't open ${name} again after a restart.`, { cause }));
            }
        }

        return setup.map(({ method, args }) => ({
            method,
            args,
            fileId,
            isSetup: true,
            resolve(reply) {
                if (reply.error === undefined) {
                    openedFileIds.add(fileId);
                } else {
                    lose(new Error(reply.error));
                }
            },
            reject: lose,
        }));
    }

    function keepSetup(method: keyof Engine, args: unknown[]) {
        const [fileId] = args as [number];
        if (method === 'open') {
            openFiles.set(fileId, { name: String(args[1]), setup: [] });
            openedFileIds.add(fileId);
        }
        if (method === 'open' || method === 'provide') {
            openFiles.get(fileId)?.setup.push({ method, args });
        }
        if (method === 'configure') {
            settings = args;
            hasSettings = worker !== undefined;
        }
    }

    function finishRunning(): QueuedCall | undefined {
        const finished = runningCall;
        runningCall = undefined;
        if (sideCall?.call === finished) {
            sideCall = undefined;
        }

        clearTimeout(timeLimitTimer);
        stopCancelLimit();

        return finished;
    }

    function rejectQueue(error: unknown) {
        for (const queued of queue.splice(0)) {
            if (queued.method === 'close' || queued.method === 'configure') {
                // queues a close or a configure again because both resolve without a worker
                queue.push(queued);
            } else {
                queued.reject(error);
            }
        }
    }

    function fail(error: Error) {
        const failed = finishRunning();
        // doesn't count a stop while a side call runs because either of the 2 calls can be the cause
        if (failed && !sideCall && repeatableMethods.includes(failed.method)) {
            const key = formatCall(failed);
            stopsByCall.set(key, { count: (stopsByCall.get(key)?.count ?? 0) + 1, lastError: error });
        }

        stop();
        if (!failed) {
            rejectQueue(error);
        } else if (failed.method === 'close') {
            queue.push(failed);
        } else {
            failed.reject(error);
        }

        sendNext();
    }

    // stops a worker whose canceled call keeps the waiting calls from running, because a call in wasm can't see the
    // cancel
    function startCancelLimit() {
        if (runningCall?.isCanceled && queue.length > 0 && cancelLimitTimer === undefined) {
            cancelLimitTimer = setTimeout(() => {
                finishRunning();
                stop();
                sendNext();
            }, options.cancelLimitMs);
        }
    }

    function stopCancelLimit() {
        clearTimeout(cancelLimitTimer);
        cancelLimitTimer = undefined;
    }

    // lets the worker's later reply to a canceled running call only start the next call because the call already
    // rejected
    function cancel(canceled: QueuedCall) {
        const index = queue.indexOf(canceled);
        canceled.isCanceled = true;
        if (index >= 0) {
            queue.splice(index, 1);
            if (queue.length === 0) {
                stopCancelLimit();
            }

            sendNext();
        } else if (sideCall?.call === canceled) {
            worker?.postMessage({ cancel: true, id: sideCall.id } satisfies WorkerRequest);
            startCancelLimit();
        } else if (runningCall === canceled) {
            worker?.postMessage({ cancel: true } satisfies WorkerRequest);
            startCancelLimit();
        }
    }

    function call<Value>(method: keyof Engine, args: unknown[], signal?: AbortSignal): Promise<Value> {
        const replied = new Promise<Reply<unknown>>((resolve, reject) => {
            if (signal?.aborted) {
                reject(new CanceledError('The call was canceled.'));
                return;
            }

            function abort() {
                reject(new CanceledError('The call was canceled.'));
                cancel(queued);
            }
            const queued: QueuedCall = {
                method,
                args,
                fileId: findFileId(method, args),
                resolve(reply) {
                    signal?.removeEventListener('abort', abort);
                    if (reply.error === undefined) {
                        keepSetup(method, args);
                        // tries every call again after a change to the open files or the settings because a call can
                        // work with another file or other settings
                        if (['open', 'provide', 'close', 'configure'].includes(method)) {
                            stopsByCall.clear();
                        }
                    }

                    resolve(reply);
                },
                reject(error) {
                    signal?.removeEventListener('abort', abort);
                    reject(error);
                },
            };
            signal?.addEventListener('abort', abort, { once: true });
            queue.push(queued);
            sendNext();
            startCancelLimit();
        });

        return replied.then(unwrap).then(value => readReplyValue(method, value)) as Promise<Value>;
    }

    return {
        claims: (name, file) => call('claims', [name, file]),
        async open(name, file) {
            const fileId = nextFileId++;
            await call('open', [fileId, name, file]);

            return fileId;
        },
        close: fileId => call('close', [fileId]),
        provide: (fileId, name, file) => call('provide', [fileId, name, file]),
        // copies the values because the page can change its object before a new worker gets the values again
        async configure(values) {
            await call('configure', [structuredClone(values)]);
        },
        list: fileId => call('list', [fileId]),
        read: (fileId, key, view, signal) => call('read', [fileId, key, view], signal),
        describe: (target, view, signal) => call('describe', [target, view], signal),
        resolve: (target, signal) => call('resolve', [target], signal),
        findReferences: (target, view, signal) => call('findReferences', [target, view], signal),
        listStrings: fileId => call('listStrings', [fileId]),
    };
}
