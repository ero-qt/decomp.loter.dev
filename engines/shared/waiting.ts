/** Waits for a promise until the time is over, or throws once the signal aborts. Neither stops the promise's work. */
export async function waitAtMost(promise: Promise<unknown>, milliseconds: number, signal: AbortSignal): Promise<void> {
    const { promise: ended, resolve: end } = Promise.withResolvers<void>();
    const timer = setTimeout(end, milliseconds);
    const abort = () => end();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
        end();
    }

    try {
        await Promise.race([promise, ended]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
    }

    signal.throwIfAborted();
}
