import { decompileRich, init, type UnluacRichResult } from 'unluac-js';
import wasmPath from 'unluac-js/unluac_wasm_bg.wasm' with { type: 'file' };
import { loadPart } from '../shared/loading';

// leaves out the comments because they show the source's path on the machine that compiled the file
function decompile(bytes: Uint8Array): Promise<UnluacRichResult> {
    return decompileRich(bytes, { generate: { comment: 'none' } });
}

/**
 * Loads unluac-js's wasm file, or throws a load error, and returns the function that decompiles a file's bytes. The
 * function throws an `UnluacError` for bytes that unluac-js can't read.
 */
export async function loadUnluac(): Promise<typeof decompile> {
    await loadPart(() => init(new URL(wasmPath, import.meta.url)), 'its decompiler', 'Lua');

    return decompile;
}
