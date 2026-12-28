import { type LoadReader, type PartMessage, type PartPort, serveParts } from './part-worker';

/** A worker for tests that runs the parts of a part queue in the test's thread. */
export class InThreadPartWorker extends EventTarget {
    /** The parts that the worker got. */
    received: Uint8Array[] = [];
    isStopped = false;
    private readonly port: PartPort = {
        onmessage: null,
        postMessage: message => {
            // copies the message like a real worker, which throws for a message that it can't copy
            const data = structuredClone(message);
            setTimeout(() => this.isStopped || this.send(data));
        },
    };

    constructor(load: LoadReader) {
        super();
        void serveParts(this.port, load);
    }

    postMessage(bytes: Uint8Array) {
        this.received.push(bytes);
        this.port.onmessage?.(new MessageEvent('message', { data: bytes }));
    }

    terminate() {
        this.isStopped = true;
    }

    send(message: PartMessage) {
        this.dispatchEvent(new MessageEvent('message', { data: message }));
    }
}

/** Starts an `InThreadPartWorker` in place of a real worker. */
export function startInThreadPartWorker(load: LoadReader): Worker {
    return new InThreadPartWorker(load) as unknown as Worker;
}
