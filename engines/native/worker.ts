import { serveEngine } from '#contract/serve';
import { mountInWorker } from './files';
import { createNativeHandlers } from './handlers';
import { findModuleUrl, loadModule, type NativeModule } from './module';

// points at the worker's folder, whose `module.json` gives the folder of the module that the worker imports with the
// first call that needs it
const engineUrl = new URL('./', import.meta.url);
let loaded: NativeModule | undefined;

async function loadSiteModule(): Promise<NativeModule> {
    loaded = await loadModule(await findModuleUrl(engineUrl));

    return loaded;
}

serveEngine(self, createNativeHandlers(loadSiteModule, mountInWorker), () => loaded?.readMemoryBytes() ?? 0);
