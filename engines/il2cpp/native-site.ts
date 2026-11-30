import { mountInWorker } from '../native/files';
import { createNativeHandlers, type NativeHandlers } from '../native/handlers';
import { findModuleUrl, loadModule, type NativeModule } from '../native/module';

/**
 * Returns native engine handlers that load the module from the native engine's folder at the URL. The worker imports
 * this file with the first read that needs it. `keep` gets the loaded module, whose memory's size the worker reports.
 */
export function createSiteNativeHandlers(nativeEngineUrl: URL, keep: (module: NativeModule) => void): NativeHandlers {
    return createNativeHandlers(async () => {
        const module = await loadModule(await findModuleUrl(nativeEngineUrl));
        keep(module);

        return module;
    }, mountInWorker);
}
