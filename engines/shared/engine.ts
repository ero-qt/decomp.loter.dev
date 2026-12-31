import { type Document, parseTarget } from '#contract/document';
import type { Description, Reference, StringUse } from '#contract/engine';
import { ok, type Reply, unwrap } from '#contract/reply';
import { findRowIndex, type Row, writeRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { findDocumentRowReply, type Refusals, refuseEngineErrors, useFile } from './refusals';

/** An open file with its rows. */
export interface EngineFile {
    name: string;
    /** The file's rows, in a new array after the rows change, because the page then lists the file again. */
    rows: Row[];
    /** The text on the file's row. */
    note: string;
    /** Whether the engine still reads parts of the file, see `Listing.isPartial`. */
    isPartial?: boolean;
}

/** A row of an open file. */
export interface FoundRow<File extends EngineFile> {
    fileId: number;
    file: File;
    row: Row;
}

type Awaitable<Value> = Value | Promise<Value>;

/** The parts of an engine that keeps its open files in the worker and doesn't take other files. */
export interface EngineParts<File extends EngineFile> {
    refusals: Refusals;
    /** The views whose documents the engine writes. */
    views: { id: string }[];
    /** The open files by their ids, which the handlers add and remove. Only an engine with its own map passes it. */
    files?: Map<number, File>;
    claims(name: string, file: Blob): Promise<boolean>;
    open(fileId: number, name: string, file: Blob, signal: AbortSignal): Promise<Reply<File>>;
    /** Takes the values of the engine's settings. Only an engine with settings has the part. */
    configure?: EngineHandlers['configure'];
    /** Frees what the engine keeps for a file outside of `files`, after the file is removed from `files`. */
    close?(fileId: number): Awaitable<Reply<void>>;
    /** Writes the document of a row with its own document in a view of the engine. */
    read(found: FoundRow<File>, view: string, signal: AbortSignal): Awaitable<Reply<Document>>;
    describeRow(found: FoundRow<File>): Awaitable<Description | null>;
    /** Finds the users of a row's symbol. */
    findUsers(found: FoundRow<File>, signal: AbortSignal): Awaitable<Reference[]>;
    /** Describes a symbol outside the open files from its target's text. */
    describeOutside?(text: string): Awaitable<Description | null>;
    /** Returns the target of the row that an open file has for an outside target's symbol, or `null` without a row. */
    resolveOutside?(text: string): string | null;
    /** Finds the users of a symbol outside the open files from its target's text. */
    findOutsideUsers?(text: string, signal: AbortSignal): Awaitable<Reference[]>;
    listStrings(fileId: number, file: File, signal: AbortSignal): Awaitable<StringUse[]>;
}

/**
 * Creates the handlers of an engine from its parts. The handlers keep the open files, find the row of a target and
 * refuse a closed file, another file, an unknown view, an unknown key and a row without its own document.
 */
export function createEngine<File extends EngineFile>(parts: EngineParts<File>): EngineHandlers {
    const { refusals, files = new Map<number, File>() } = parts;
    const views = parts.views.map(view => view.id);
    // open file -> the rows of the file's last listing, unless the listing was partial
    const listedRows = new WeakMap<File, Row[]>();

    // calls the function for a target's row or for the text of a symbol outside the open files, or returns `undefined`
    // for any other target, like a closed file's row
    function useTarget<Result>(
        target: string,
        useRow: (found: FoundRow<File>) => Result,
        useOutside?: (text: string) => Result,
    ): Result | undefined {
        const parsed = parseTarget(target);
        if ('outside' in parsed) {
            return useOutside?.(parsed.outside);
        }
        if (!('fileId' in parsed)) {
            return undefined;
        }

        const { fileId, key } = parsed;
        const file = files.get(fileId);
        const row = file?.rows[findRowIndex(file.rows, key)];

        return file && row && useRow({ fileId, file, row });
    }

    return refuseEngineErrors({
        async claims(name, file) {
            return ok(await parts.claims(name, file));
        },
        async open(fileId, name, file, signal) {
            files.set(fileId, unwrap(await parts.open(fileId, name, file, signal)));

            return ok(undefined);
        },
        close(fileId) {
            useFile(files, fileId, refusals);
            files.delete(fileId);

            return parts.close?.(fileId) ?? ok(undefined);
        },
        provide(fileId) {
            useFile(files, fileId, refusals);

            return refusals.otherFile();
        },
        // leaves out a missing `configure` because `serveEngine` replies by itself when the handlers don't have one
        ...(parts.configure && { configure: parts.configure }),
        list(fileId) {
            const file = useFile(files, fileId, refusals);
            const { rows, note, isPartial } = file;
            if (isPartial) {
                listedRows.delete(file);
            } else {
                listedRows.set(file, rows);
            }

            return ok({ ...writeRows(rows), note, missingFiles: [], isPartial });
        },
        async read(fileId, key, view, signal) {
            const file = useFile(files, fileId, refusals);
            const row = unwrap(findDocumentRowReply(file, key, view, views, refusals));
            const document = unwrap(await parts.read({ fileId, file, row }, view, signal));
            const listed = listedRows.get(file);

            return ok(listed && listed !== file.rows ? { ...document, hasNewRows: true } : document);
        },
        async describe(target, view) {
            return views.includes(view) ? ok(await useTarget(target, parts.describeRow, parts.describeOutside) ?? null) : refusals.view(view);
        },
        resolve(target) {
            return ok(useTarget<string | null>(target, () => target, parts.resolveOutside) ?? null);
        },
        async findReferences(target, view, signal) {
            if (!views.includes(view)) {
                return refusals.view(view);
            }

            const users = await useTarget(
                target,
                found => parts.findUsers(found, signal),
                text => parts.findOutsideUsers?.(text, signal) ?? [],
            );

            return ok(users ?? []);
        },
        async listStrings(fileId, signal) {
            return ok(await parts.listStrings(fileId, useFile(files, fileId, refusals), signal));
        },
    });
}
