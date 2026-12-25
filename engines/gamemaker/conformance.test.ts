import { testEngine } from '#contract/conformance';
import { testLoadFailure } from '#contract/conformance-testing';
import { useInThreadWorker } from '#contract/in-thread-worker';
import { fixture } from './fixture';
import { createGameMakerHandlers } from './handlers';
import type { GameMakerRuntime } from './runtime';
import { loadTestRuntime, useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

testEngine('gamemaker engine', connect, fixture, 60000);

// serves the engine with a loader that fails like a lost connection as often as `failures` and then loads the runtime
function connectWithFailures(failures: number) {
    let failed = 0;
    async function loadFailing(): Promise<GameMakerRuntime> {
        if (failed < failures) {
            failed++;
            throw new Error('Failed to fetch dynamically imported module.');
        }

        return loadTestRuntime();
    }

    useInThreadWorker(() => createGameMakerHandlers(loadFailing));

    return connect();
}

testLoadFailure('gamemaker engine', connectWithFailures, fixture, 60000);
