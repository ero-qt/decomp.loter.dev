import { serveEngine } from '#contract/serve';
import { createLuaHandlers } from './handlers';
import { loadUnluac } from './unluac';

let memory: WebAssembly.Memory | undefined;

// imports unluac-js's glue again, which build.ts copies beside the worker, because only the glue has the wasm's memory
async function loadSiteUnluac(): ReturnType<typeof loadUnluac> {
    const decompile = await loadUnluac();
    const glue = await import(new URL('unluac_wasm.js', import.meta.url).href);
    memory = (await glue.default()).memory;

    return decompile;
}

serveEngine(self, createLuaHandlers(loadSiteUnluac), () => memory?.buffer.byteLength ?? 0);
