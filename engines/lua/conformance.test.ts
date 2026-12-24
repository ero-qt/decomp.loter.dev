import { testEngine } from '#contract/conformance';
import { testLoadFailure } from '#contract/conformance-testing';
import { useInThreadWorker } from '#contract/in-thread-worker';
import { LoadError } from '../shared/loading';
import { fixture } from './fixture';
import { createLuaHandlers } from './handlers';
import { useLuaEngine } from './testing';
import { loadUnluac } from './unluac';

const connect = useLuaEngine();

testEngine('lua engine', connect, fixture, 60000);

// serves the engine with a loader that fails like a lost connection as often as `failures` and then loads unluac-js
function connectWithFailures(failures: number) {
    let failed = 0;
    async function loadFailing(): ReturnType<typeof loadUnluac> {
        if (failed < failures) {
            failed++;
            throw new LoadError("The Lua engine couldn't load its decompiler: Failed to fetch");
        }

        return loadUnluac();
    }

    useInThreadWorker(() => createLuaHandlers(loadFailing));

    return connect();
}

testLoadFailure('lua engine', connectWithFailures, fixture, 60000);
