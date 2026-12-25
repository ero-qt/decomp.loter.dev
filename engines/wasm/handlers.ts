import { failed, ok, type Reply } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { readStartHex } from '../shared/magic';
import manifest from './manifest.json' with { type: 'json' };

const [magic] = manifest.magics;

function refuseFiles(): Reply<never> {
    return failed("The WebAssembly engine can't open files yet.");
}

/** Returns the wasm engine's handlers, which claim modules and components by their magic and refuse the other calls. */
export function createWasmHandlers(): EngineHandlers {
    return {
        async claims(_, file) {
            return ok((await readStartHex(file, magic.length / 2)) === magic);
        },
        open: refuseFiles,
        close: refuseFiles,
        provide: refuseFiles,
        list: refuseFiles,
        read: refuseFiles,
        describe: refuseFiles,
        resolve: refuseFiles,
        findReferences: refuseFiles,
        listStrings: refuseFiles,
    };
}
