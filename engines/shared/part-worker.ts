import { readErrorText } from '#contract/reply';

/** The result of a part of a file, or why the part's worker stopped before the result. */
export type PartOutcome<Result> = { result: Result } | { stopped: 'crash' | 'timeLimit' };

/**
 * A message that a part queue's worker sends. The worker sends `ready` once its library is loaded, or the error's text
 * when the library doesn't load, then the outcome of each part.
 */
export type PartMessage = { ready: true } | { loadError: string } | PartOutcome<unknown>;

/** The part of a worker's global scope that `serveParts` uses. */
export interface PartPort {
    onmessage: ((event: MessageEvent<Uint8Array>) => void) | null;
    postMessage(message: PartMessage): void;
}

/** Loads a library and returns the function that reads the bytes of a part with the library. */
export type LoadReader = () => Promise<(bytes: Uint8Array) => unknown>;

/**
 * Loads the library that reads the parts of a part queue, then sends the result of each part that the worker gets.
 * Sends a crash for a part whose reader throws because the library's memory can stay broken after that.
 */
export async function serveParts(port: PartPort, load: LoadReader): Promise<void> {
    const loading = load();
    // listens before the library is loaded because Bun, which runs the tests, stops a worker that doesn't listen
    port.onmessage = async ({ data }) => {
        try {
            const readPart = await loading;
            port.postMessage({ result: await readPart(data) });
        } catch {
            port.postMessage({ stopped: 'crash' });
        }
    };

    try {
        await loading;
        port.postMessage({ ready: true });
    } catch (error) {
        port.postMessage({ loadError: readErrorText(error) });
    }
}

/** Returns the function that starts a part queue's worker from its script's URL in an engine's worker. */
export function createWorkerStarter({ href }: URL): () => Worker {
    // makes the URL a trusted one because the site's content security policy requires trusted types for a worker's
    // script
    const policy: Pick<TrustedTypePolicy, 'createScriptURL'> | undefined = self.trustedTypes?.createPolicy('part-worker', {
        createScriptURL: () => href,
    });

    // casts a trusted URL because TypeScript's `Worker` only takes a string or a `URL`
    return () => new Worker((policy?.createScriptURL(href) ?? href) as string, { type: 'module' });
}
