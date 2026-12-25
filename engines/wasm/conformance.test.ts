import { testEngine } from '#contract/conformance';
import { testLoadFailure } from '#contract/conformance-testing';
import { useInThreadWorker } from '#contract/in-thread-worker';
import { LoadError } from '../shared/loading';
import { fixture } from './fixture';
import { createWasmHandlers, type Parser } from './handlers';
import { connectWasm, useWasmEngine } from './testing';

testEngine('wasm engine', useWasmEngine(), fixture);

// serves the engine with a loader that fails like a lost connection as often as `failures` and then loads the parser
function connectWithFailures(failures: number) {
    let failed = 0;
    async function loadFailing(): Promise<Parser> {
        if (failed < failures) {
            failed++;
            throw new LoadError("The WebAssembly engine couldn't load its parser: 503 Service Unavailable");
        }

        return import('./parser');
    }

    useInThreadWorker(() => createWasmHandlers(loadFailing));

    return connectWasm();
}

testLoadFailure('wasm engine', connectWithFailures, fixture);
