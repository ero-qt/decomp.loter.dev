import { CanceledError } from '#contract/reply';
import { createLoadError } from './loading';
import type { PartMessage, PartOutcome } from './part-worker';

/** A part that waits in a part queue or runs in the queue's worker. */
export interface Part<Result> {
    /**
     * Rejects with a `LoadError` when the worker doesn't load and with a `CanceledError` when the part's owner drops
     * its parts.
     */
    outcome: Promise<PartOutcome<Result>>;
    /**
     * Runs the part next, for a part that a document waits for. Stops another part that runs, which runs again later:
     * right after the part when it was hurried too, else at its place by size. Only the first call does that, because
     * the page reads a document that waits again and again.
     */
    hurry(): void;
}

interface QueuedPart<Result> {
    bytes: Uint8Array;
    owner: unknown;
    isHurried: boolean;
    resolve(outcome: PartOutcome<Result>): void;
    reject(error: Error): void;
}

/**
 * Creates a queue that runs the parts of files, like the scripts of an archive, one at a time in a worker of its own,
 * because a library that reads a part can crash or never end. The next part runs in a new worker after a part that
 * crashed the worker, ran longer than the time limit or got stopped for a hurried part. The worker starts with the
 * first part and stops as soon as no part waits, because Chromium keeps the worker running after the page stops the
 * engine's worker around it.
 *
 * Rejects every part with a `LoadError` when the worker doesn't load. A later part then loads the worker again.
 */
export function createPartQueue<Result>(startWorker: () => Worker, what: string, engineName: string, timeLimitMs: number) {
    // the hurried parts, the one hurried last first, then the other parts by size
    const waiting: QueuedPart<Result>[] = [];
    let running: QueuedPart<Result> | undefined;
    let worker: Worker | undefined;
    let isLoaded = false;
    let loaded = Promise.withResolvers<void>();
    let timeLimitTimer: ReturnType<typeof setTimeout> | undefined;

    function stopWorker() {
        clearTimeout(timeLimitTimer);
        worker?.terminate();
        worker = undefined;
        if (isLoaded) {
            isLoaded = false;
            loaded = Promise.withResolvers();
        }
    }

    function finish(outcome: PartOutcome<Result>) {
        clearTimeout(timeLimitTimer);
        if ('stopped' in outcome) {
            stopWorker();
        }

        running?.resolve(outcome);
        running = undefined;
        runNext();
    }

    function failLoad(reason: unknown) {
        stopWorker();

        const error = createLoadError(what, engineName, reason);
        for (const part of waiting.splice(0)) {
            part.reject(error);
        }
    }

    function start() {
        const startedWorker = startWorker();
        worker = startedWorker;

        // ignores the events of a stopped worker because a browser may deliver the events after the stop
        startedWorker.addEventListener('message', ({ data }: MessageEvent<PartMessage>) => {
            if (startedWorker !== worker) {
                return;
            }

            if ('ready' in data) {
                isLoaded = true;
                loaded.resolve();
                runNext();
            } else if ('loadError' in data) {
                failLoad(data.loadError);
            } else {
                finish(data as PartOutcome<Result>);
            }
        });
        startedWorker.addEventListener('error', event => {
            // keeps the browser from passing the error on to the page, which would stop the engine's worker
            event.preventDefault();
            if (startedWorker !== worker) {
                return;
            }

            if (isLoaded) {
                finish({ stopped: 'crash' });
            } else {
                // takes an error without a message as a script that didn't load because Chromium sends a message when
                // the script throws
                failLoad(event.message || 'The connection may be lost.');
            }
        });
    }

    // leaves every part in the queue until the worker is loaded, because a part that comes meanwhile can go first
    function runNext() {
        if (running) {
            return;
        }

        if (waiting.length === 0) {
            stopWorker();
        } else if (!worker) {
            try {
                start();
            } catch (error) {
                failLoad(error);
            }
        } else if (isLoaded) {
            running = waiting.shift()!;
            timeLimitTimer = setTimeout(() => finish({ stopped: 'timeLimit' }), timeLimitMs);
            worker.postMessage(running.bytes);
        }
    }

    // puts a part behind the hurried parts and the parts that aren't larger
    function enqueue(part: QueuedPart<Result>) {
        const index = waiting.findIndex(({ isHurried, bytes }) => !isHurried && bytes.length > part.bytes.length);
        waiting.splice(index < 0 ? waiting.length : index, 0, part);
    }

    function hurry(part: QueuedPart<Result>) {
        const index = waiting.indexOf(part);
        const wasHurried = part.isHurried;
        part.isHurried = true;
        // leaves a part alone that was hurried before, runs or is finished
        if (wasHurried || index < 0) {
            return;
        }

        waiting.splice(index, 1);

        if (running) {
            const stopped = running;
            running = undefined;
            stopWorker();
            if (stopped.isHurried) {
                waiting.unshift(stopped);
            } else {
                enqueue(stopped);
            }
        }

        waiting.unshift(part);
        runNext();
    }

    return {
        /**
         * Queues a part behind the smaller parts, because a part that crashes or never ends is usually large. The
         * parts wait until the worker is loaded, so the smallest part goes first when a file queues all its parts at
         * once. The owner is a value like the id of the part's file.
         */
        run(bytes: Uint8Array, owner: unknown): Part<Result> {
            const { promise: outcome, resolve, reject } = Promise.withResolvers<PartOutcome<Result>>();
            const part: QueuedPart<Result> = { bytes, owner, isHurried: false, resolve, reject };
            enqueue(part);
            runNext();

            return { outcome, hurry: () => hurry(part) };
        },
        /**
         * Waits until the worker, or the next worker after a stop, is loaded. Keeps waiting when the worker doesn't
         * load, which rejects the outcomes of the waiting parts.
         */
        waitForLoad(): Promise<void> {
            return loaded.promise;
        },
        /** Rejects the parts of an owner, like a file that closes, with a `CanceledError`, also the running part. */
        drop(owner: unknown) {
            const dropped = waiting.filter(part => part.owner === owner);
            waiting.splice(0, waiting.length, ...waiting.filter(part => part.owner !== owner));
            if (running && running.owner === owner) {
                dropped.push(running);
                running = undefined;
                stopWorker();
            }

            runNext();

            for (const part of dropped) {
                part.reject(new CanceledError('The part was canceled.'));
            }
        },
    };
}
