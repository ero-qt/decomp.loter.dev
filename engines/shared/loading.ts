import { EngineError, readErrorText } from '#contract/reply';

/** An error of a part that an engine loads, like a chunk that didn't load, which a handler refuses its call with. */
export class LoadError extends EngineError {}

/**
 * Returns the function that runs the load with its first call and gives the same load after that. Forgets a failed
 * load, so the next call loads again, because the connection can come back.
 */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
    let loading: Promise<T> | undefined;

    return () => {
        loading ??= load().catch((error: unknown) => {
            loading = undefined;
            throw error;
        });

        return loading;
    };
}

/** Creates the load error of `what` with the engine's name, like `native`, and the text of `error`. */
export function createLoadError(what: string, engineName: string, error: unknown): LoadError {
    return new LoadError(`The ${engineName} engine couldn't load ${what}: ${readErrorText(error)}`);
}

/** Calls `load`, or throws a load error with the engine's name, like `native`, and `what` when `load` fails. */
export async function loadPart<T>(load: () => Promise<T>, what: string, engineName: string): Promise<T> {
    try {
        return await load();
    } catch (error) {
        throw createLoadError(what, engineName, error);
    }
}

/** Fetches a file's bytes, or throws a load error like `loadPart`. */
export function fetchBytes(url: URL, what: string, engineName: string): Promise<Uint8Array> {
    async function fetchAll(): Promise<Uint8Array> {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`${response.status} ${response.statusText}`);
        }

        return new Uint8Array(await response.arrayBuffer());
    }

    return loadPart(fetchAll, what, engineName);
}

/**
 * Imports a module by its URL at run time, because a bundle then leaves the module out, or throws a load error like
 * `loadPart`.
 */
export function importModule<T>(url: string, what: string, engineName: string): Promise<T> {
    return loadPart(() => import(url), what, engineName);
}
