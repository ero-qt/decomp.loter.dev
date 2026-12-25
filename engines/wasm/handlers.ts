import { type Document, formatTarget } from '#contract/document';
import type { Reference } from '#contract/engine';
import { failed, ok, type Reply } from '#contract/reply';
import { writeRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { LoadError, loadOnce, refuseLoadErrors } from '../shared/loading';
import { readStartHex } from '../shared/magic';
import { createRefusals, findDocumentRowReply } from '../shared/refusals';
import { createYielder } from '../shared/yielding';
import { describeTarget, findTargetRow } from './describe';
import manifest from './manifest.json' with { type: 'json' };
import type { ByteRange, WasmModule } from './module';
import type { EntryUsers } from './references';
import { findLineRange, listRows, type WasmRows, writeNote } from './rows';
import { listStrings } from './strings';
import { writeWatTokens } from './tokens';
import type { WatLines } from './wat';

/** An open module with its bytes and rows. */
export interface OpenFile extends WasmRows {
    name: string;
    bytes: Uint8Array<ArrayBuffer>;
    module: WasmModule;
    /** The WAT of a module up to `maxCachedBytes`, which the first read writes. */
    wat?: WatLines;
    /** The users of each function and global, which the first search for users collects. */
    users?: EntryUsers;
}

/** The part of the engine that runs wasmparser, which the worker loads with the first file that it opens. */
export type Parser = typeof import('./parser');

const [magic] = manifest.magics;
// the largest module that the engine opens, because the engine keeps the module's bytes and its WAT in memory
const maxFileBytes = 256 * 1024 * 1024;

// the largest module whose WAT the engine keeps after the first read, because the WAT of a 10 MB module took 1 GB and a
// read of a larger module only keeps its document's lines
const maxCachedBytes = 1024 * 1024;

// the views whose documents the engine writes
const views = manifest.views.map(view => view.id);

const refusals = createRefusals('WebAssembly');

async function importParser(): Promise<Parser> {
    try {
        return await import('./parser');
    } catch (error) {
        throw new LoadError(`The WebAssembly engine couldn't load its parser: ${error instanceof Error ? error.message : error}`);
    }
}

/**
 * Returns the wasm engine's handlers, which keep the open modules in memory and load wasmparser with the loader, the
 * import of its chunk by default.
 */
export function createWasmHandlers(loadParser: () => Promise<Parser> = loadOnce(importParser)): EngineHandlers {
    const files = new Map<number, OpenFile>();

    function handleFile<Value>(fileId: number, handle: (file: OpenFile) => Reply<Value>): Reply<Value> {
        const file = files.get(fileId);

        return file ? handle(file) : refusals.file(fileId);
    }

    async function open(fileId: number, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<Reply<void>> {
        const parser = await loadParser();
        if (parser.hasOtherVersion(bytes)) {
            return failed(`${name} is a WebAssembly component or a module of another version, which the engine can't open.`);
        }

        let module: WasmModule;
        try {
            module = parser.readModule(bytes);
        } catch (error) {
            return failed(`The engine can't read ${name}: ${error instanceof Error ? error.message : error}`);
        }

        files.set(fileId, { name, bytes, module, ...listRows(module) });

        return ok(undefined);
    }

    // reads the lines of the range, from the module's WAT that the first read keeps for a small module
    async function readLines(parser: Parser, file: OpenFile, range: ByteRange, signal: AbortSignal): Promise<WatLines> {
        const yieldTurn = createYielder(signal);
        if (file.bytes.length > maxCachedBytes) {
            return parser.disassembleLines(file.bytes, file.module, offset => offset >= range.start && offset < range.end, yieldTurn);
        }

        file.wat ??= await parser.disassembleLines(file.bytes, file.module, () => true, yieldTurn);

        return file.wat;
    }

    async function read(fileId: number, file: OpenFile, key: number, signal: AbortSignal): Promise<Reply<Document>> {
        const parser = await loadParser();
        const item = file.items[key];
        const range = findLineRange(item);
        const lines = await readLines(parser, file, range, signal);
        const text = 'title' in item ? parser.writeSectionText(lines, item) : parser.writeFunctionText(lines, range);

        return ok(writeWatTokens(fileId, file, key, text));
    }

    // finds the functions whose code uses a row's entry, from the users that the first search collects
    async function findUsers(target: string, signal: AbortSignal): Promise<Reference[]> {
        const found = findTargetRow(files, target);
        const item = found?.file.items[found.index];
        if (!found || !item || 'title' in item) {
            return [];
        }

        const { fileId, file } = found;
        file.users ??= await (await loadParser()).collectUsers(file.bytes, file.module, createYielder(signal));

        return [...(file.users.get(item) ?? [])].map(user => ({ user: formatTarget({ fileId, key: file.entryRows.get(user)! }), ranges: null }));
    }

    return refuseLoadErrors({
        async claims(_, file) {
            return ok((await readStartHex(file, magic.length / 2)) === magic);
        },
        async open(fileId, name, file) {
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            return open(fileId, name, await file.bytes());
        },
        close(fileId) {
            return handleFile(fileId, () => {
                files.delete(fileId);

                return ok(undefined);
            });
        },
        provide(fileId) {
            return handleFile(fileId, () => failed("The WebAssembly engine doesn't take other files."));
        },
        list(fileId) {
            return handleFile(fileId, ({ rows, module }) => ok({ ...writeRows(rows), note: writeNote(module), missingFiles: [] }));
        },
        async read(fileId, key, view, signal) {
            const file = files.get(fileId);
            if (!file) {
                return refusals.file(fileId);
            }

            const row = findDocumentRowReply(file, key, view, views, refusals);

            return row.error === undefined ? read(fileId, file, key, signal) : row;
        },
        describe(target, view) {
            return views.includes(view) ? ok(describeTarget(files, target)) : refusals.view(view);
        },
        resolve(target) {
            return ok(findTargetRow(files, target) ? target : null);
        },
        async findReferences(target, view, signal) {
            return views.includes(view) ? ok(await findUsers(target, signal)) : refusals.view(view);
        },
        listStrings(fileId) {
            return handleFile(fileId, file => ok(listStrings(file.module)));
        },
    });
}
