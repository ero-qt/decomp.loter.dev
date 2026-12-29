import { testEngine } from '#contract/conformance';
import { testLoadFailure } from '#contract/conformance-testing';
import { useInThreadWorker } from '#contract/in-thread-worker';
import { startInThreadPartWorker } from '../shared/part-testing';
import { loadDecompiler } from './decompiler';
import { fixture } from './fixture';
import { createLuaHandlers } from './handlers';
import { useLuaEngine } from './testing';

const connect = useLuaEngine();

testEngine('lua engine', connect, fixture, 60000);

// serves the engine with a decompiler that fails to load like a lost connection as often as `failures`
function connectWithFailures(failures: number) {
    let failed = 0;
    async function loadFailing(): ReturnType<typeof loadDecompiler> {
        if (failed < failures) {
            failed++;
            throw new Error('Failed to fetch');
        }

        return loadDecompiler();
    }

    useInThreadWorker(() => createLuaHandlers(() => startInThreadPartWorker(loadFailing)));

    return connect();
}

testLoadFailure('lua engine', connectWithFailures, fixture, 60000);
