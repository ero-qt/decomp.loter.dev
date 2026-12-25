import { failed, ok, type Reply } from '#contract/reply';
import { writeRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { LoadError, loadOnce, refuseLoadErrors } from '../shared/loading';
import { readStartHex } from '../shared/magic';
import { createRefusals } from '../shared/refusals';
import manifest from './manifest.json' with { type: 'json' };
import type { WasmModule } from './module';
import { listRows, type WasmRows } from './rows';

/** An open module with its bytes and rows. */
export interface OpenFile extends WasmRows {
    name: string;
    bytes: Uint8Array<ArrayBuffer>;
    module: WasmModule;
}

/** The part of the engine that runs wasmparser, which the worker loads with the first file that it opens. */
export type Parser = typeof import('./module');

const [magic] = manifest.magics;
// the largest module that the engine opens, because the engine keeps the module's bytes and its WAT in memory
const maxFileBytes = 256 * 1024 * 1024;

const refusals = createRefusals('WebAssembly');

async function importParser(): Promise<Parser> {
    try {
        return await import('./module');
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
        read: refuseUnwritten,
        describe: refuseUnwritten,
        resolve: refuseUnwritten,
        findReferences: refuseUnwritten,
        listStrings: refuseUnwritten,
    });
}
