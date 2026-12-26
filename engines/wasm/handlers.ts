import { formatTarget } from '#contract/document';
import { failed, ok } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { createEngine } from '../shared/engine';
import { loadOnce, loadPart } from '../shared/loading';
import { readStartHex } from '../shared/magic';
import { createRefusals } from '../shared/refusals';
import { createYielder } from '../shared/yielding';
import { describeRow } from './describe';
import manifest from './manifest.json' with { type: 'json' };
import type { WasmModule } from './module';
import type { EntryUsers } from './references';
import { listRows, type WasmRows, writeNote } from './rows';
import { listStrings } from './strings';
import { writeWatTokens } from './tokens';

/** An open module with its bytes and rows. */
export interface OpenFile extends WasmRows {
    name: string;
    /** The text on the file's row, which counts the data segments that the documents cut. */
    note: string;
    bytes: Uint8Array<ArrayBuffer>;
    module: WasmModule;
    /** The users of each function and global, which the first search for users collects. */
    users?: EntryUsers;
}

/** The part of the engine that runs wasmparser, which the worker loads with the first file that it opens. */
export type Parser = typeof import('./parser');

const [magic] = manifest.magics;
// the largest module that the engine opens, because the engine keeps the module's bytes in memory
const maxFileBytes = 256 * 1024 * 1024;

const refusals = createRefusals('WebAssembly');

// wasmparser doesn't check whether the module has the types and entries that its other parts use
function writeReason(error: unknown): string {
    return error instanceof Error && !(error instanceof TypeError) ? error.message : 'the module is damaged';
}

function importParser(): Promise<Parser> {
    return loadPart(() => import('./parser'), 'its parser', 'WebAssembly');
}

/**
 * Returns the wasm engine's handlers, which keep the open modules in memory and load wasmparser with the loader, the
 * import of its chunk by default.
 */
export function createWasmHandlers(loadParser: () => Promise<Parser> = loadOnce(importParser)): EngineHandlers {
    return createEngine<OpenFile>({
        refusals,
        views: manifest.views,
        async claims(_, file) {
            return (await readStartHex(file, magic.length / 2)) === magic;
        },
        async open(_, name, file) {
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            const bytes = await file.bytes();
            const parser = await loadParser();
            if (parser.hasOtherVersion(bytes)) {
                return failed(`${name} is a WebAssembly component or a module of another version, which the engine can't open.`);
            }

            let module: WasmModule;
            try {
                module = parser.readModule(bytes);
            } catch (error) {
                return failed(`The engine can't read ${name}: ${writeReason(error)}`);
            }

            return ok({ name, note: writeNote(module), bytes, module, ...listRows(module) });
        },
        async read({ fileId, file, row: { key, name } }, _, signal) {
            const { writeWat } = await loadParser();
            let text: string;
            try {
                text = await writeWat(file.bytes, file.module, file.items[key], createYielder(signal));
            } catch (error) {
                signal.throwIfAborted();

                return failed(`The engine can't read ${name}: ${writeReason(error)}`);
            }

            return ok(writeWatTokens(fileId, file, key, text));
        },
        describeRow,
        // finds the functions whose code uses a row's entry, from the users that the first search collects
        async findUsers({ fileId, file, row }, signal) {
            const item = file.items[row.key];
            if ('title' in item) {
                return [];
            }

            file.users ??= await (await loadParser()).collectUsers(file.bytes, file.module, createYielder(signal));

            return [...(file.users.get(item) ?? [])].map(user => ({ user: formatTarget({ fileId, key: file.entryRows.get(user)! }), ranges: null }));
        },
        listStrings: (_, { module }) => listStrings(module),
    });
}
