import type { Document } from '#contract/document';
import { failed, ok, type Reply } from '#contract/reply';
import { writeRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { LoadError, loadOnce, refuseLoadErrors } from '../shared/loading';
import { readStartHex } from '../shared/magic';
import { createRefusals, findDocumentRowReply } from '../shared/refusals';
import { createYielder } from '../shared/yielding';
import manifest from './manifest.json' with { type: 'json' };
import type { ByteRange, WasmModule } from './module';
import { listRows, type WasmRows } from './rows';
import { writeWatTokens } from './tokens';
import type { WatLines } from './wat';

/** An open module with its bytes and rows. */
export interface OpenFile extends WasmRows {
    name: string;
    bytes: Uint8Array<ArrayBuffer>;
    module: WasmModule;
    /** The WAT of a module up to `maxCachedBytes`, which the first read writes. */
    wat?: WatLines;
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

function refuseUnwritten(): Reply<never> {
    return failed("The WebAssembly engine can't write this yet.");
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
        const range = 'title' in item ? item : item.range!;
        const lines = await readLines(parser, file, range, signal);
        const text = 'title' in item ? parser.writeSectionText(lines, item) : parser.writeFunctionText(lines, range);

        return ok(writeWatTokens(fileId, file, key, text));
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
            return handleFile(fileId, ({ rows }) => ok({ ...writeRows(rows), note: '', missingFiles: [] }));
        },
        async read(fileId, key, view, signal) {
            const file = files.get(fileId);
            if (!file) {
                return refusals.file(fileId);
            }

            const row = findDocumentRowReply(file, key, view, views, refusals);

            return row.error === undefined ? read(fileId, file, key, signal) : row;
        },
        describe: refuseUnwritten,
        resolve: refuseUnwritten,
        findReferences: refuseUnwritten,
        listStrings: refuseUnwritten,
    });
}
