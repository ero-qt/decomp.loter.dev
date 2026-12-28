import { EngineError, failed, ok, type Reply, unwrap } from '#contract/reply';
import { findRowIndex, type Row } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { modifiersOf } from '#contract/symbols';

/** Returns the refusals that every engine gives, as failed replies whose texts have the engine's name, like `Java`. */
export function createRefusals(engineName: string) {
    const file = (fileId: number) => failed(`The ${engineName} engine doesn't have an open file with the id ${fileId}.`);

    return {
        file,
        otherFile: () => failed(`The ${engineName} engine doesn't take other files.`),
        view: (view: string) => failed(`The ${engineName} engine doesn't have the view ${view}.`),
        /** Refuses a key that the file's rows don't have, which an engine can write in its own form, like hex. */
        key: (fileName: string, key: number | string) => failed(`${fileName} doesn't have a symbol with the key ${key}.`),
        noDocument: (rowName: string) => failed(`${rowName} doesn't have its own document.`),
        largeFile: (name: string, maxBytes: number) => failed(`${name} has more than ${maxBytes / 1024 / 1024} MB, which the engine can't open.`),
        outOfMemory: (name: string) => failed(`${name} doesn't fit in the engine's memory.`),
    };
}

export type Refusals = ReturnType<typeof createRefusals>;

/**
 * Returns the open file with an id, or throws the refusal of a closed file, which `refuseEngineErrors` turns into a
 * failed reply.
 */
export function useFile<File>(files: Map<number, File>, fileId: number, refusals: Refusals): File {
    return files.get(fileId) ?? unwrap(refusals.file(fileId));
}

/**
 * Finds the row of a key for a read, which takes a row with its own document and a view of the engine, and refuses
 * the view, the key or the row otherwise.
 */
export function findDocumentRowReply(
    file: { name: string; rows: Row[] },
    key: number,
    view: string,
    views: string[],
    refusals: Refusals,
): Reply<Row> {
    const row = file.rows[findRowIndex(file.rows, key)];
    if (!views.includes(view)) {
        return refusals.view(view);
    }
    if (!row) {
        return refusals.key(file.name, key);
    }
    if (!modifiersOf(row.flags).includes('document')) {
        return refusals.noDocument(row.name);
    }

    return ok(row);
}

/**
 * Turns the engine errors that the handlers throw into failed replies, like the refusal that a handler unwraps or the
 * error of a part that didn't load, because the worker stays usable after them.
 */
export function refuseEngineErrors<Handlers extends EngineHandlers>(handlers: Handlers): Handlers {
    const calls = Object.entries(handlers as unknown as Record<string, (...args: never[]) => Promise<Reply<unknown>>>);
    const refusing = calls.map(([name, handler]) => {
        async function refuse(...args: never[]): Promise<Reply<unknown>> {
            try {
                return await handler(...args);
            } catch (error) {
                if (error instanceof EngineError) {
                    return failed(error.message);
                }

                throw error;
            }
        }

        return [name, refuse];
    });

    return Object.fromEntries(refusing) as unknown as Handlers;
}
