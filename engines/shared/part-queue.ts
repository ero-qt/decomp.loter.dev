import { CanceledError } from '#contract/reply';
import { createLoadError } from './loading';
import type { PartMessage, PartOutcome } from './part-worker';

interface QueuedPart<Result> {
    bytes: Uint8Array;
    owner: unknown;
    resolve(outcome: PartOutcome<Result>): void;
    reject(error: Error): void;
}

/**
 * Creates a queue that runs the parts of files, like the scripts of an archive, one at a time in a worker of its own,
 * because a library that reads a part can crash or never end. The next part runs in a new worker after a part that
 * crashed the worker or ran longer than the time limit. The worker starts with the first part and stops as soon as no
 * part waits, because Chromium keeps the worker running after the page stops the engine's worker around it.
 *
 * Rejects every part with a `LoadError` when the worker doesn't load. A later part then loads the worker again.
 */
export function createPartQueue<Result>(startWorker: () => Worker, what: string, engineName: string, timeLimitMs: number) {
    const waiting: QueuedPart<Result>[] = [];
    let running: QueuedPart<Result> | undefined;
    let worker: Worker | undefined;
    let timeLimitTimer: ReturnType<typeof setTimeout> | undefined;

    function stopWorker() {
        clearTimeout(timeLimitTimer);
        worker?.terminate();
        worker = undefined;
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
        running?.reject(error);
        running = undefined;
        for (const part of waiting.splice(0)) {
            part.reject(error);
        }
    }

    // starts the time limit with the message because a part doesn't run yet while it waits or while the worker loads
    function send() {
        timeLimitTimer = setTimeout(() => finish({ stopped: 'timeLimit' }), timeLimitMs);
        worker?.postMessage(running?.bytes);
    }

    function start() {
        const startedWorker = startWorker();
        let isReady = false;
        worker = startedWorker;

        // ignores the events of a stopped worker because a browser may deliver the events after the stop
        startedWorker.addEventListener('message', ({ data }: MessageEvent<PartMessage>) => {
            if (startedWorker !== worker) {
                return;
            }

            if ('ready' in data) {
                isReady = true;
                send();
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

            if (isReady) {
                finish({ stopped: 'crash' });
            } else {
                // takes an error without a message as a script that didn't load because Chromium sends a message when
                // the script throws
                failLoad(event.message || 'The connection may be lost.');
            }
        });
    }

    function runNext() {
        if (running) {
            return;
        }

        running = waiting.shift();
        if (!running) {
            stopWorker();
        } else if (worker) {
            send();
        } else {
            try {
                start();
            } catch (error) {
                failLoad(error);
            }
        }
    }

    // takes an owner's parts out of the queue and stops the worker when 1 of the parts runs
    function takeParts(owner: unknown): QueuedPart<Result>[] {
        const parts = waiting.filter(part => part.owner === owner);
        waiting.splice(0, waiting.length, ...waiting.filter(part => part.owner !== owner));

        if (running && running.owner === owner) {
            parts.push(running);
            running = undefined;
            stopWorker();
            runNext();
        }

        return parts;
    }

    return {
        /**
         * Runs a part after the smaller waiting parts, because a part that crashes or never ends is usually a large
         * one. The owner is a value like the id of the part's file.
         */
        run(bytes: Uint8Array, owner: unknown): Promise<PartOutcome<Result>> {
            return new Promise((resolve, reject) => {
                const index = waiting.findIndex(part => part.bytes.length > bytes.length);
                waiting.splice(index < 0 ? waiting.length : index, 0, { bytes, owner, resolve, reject });
                runNext();
            });
        },
        /** Stops the parts of an owner, like a file whose parts take too long in all, with the `timeLimit` outcome. */
        expire(owner: unknown) {
            for (const part of takeParts(owner)) {
                part.resolve({ stopped: 'timeLimit' });
            }
        },
        /** Rejects the parts of an owner, like a file that closes, with a `CanceledError`, also the running part. */
        drop(owner: unknown) {
            for (const part of takeParts(owner)) {
                part.reject(new CanceledError('The part was canceled.'));
            }
        },
    };
}
