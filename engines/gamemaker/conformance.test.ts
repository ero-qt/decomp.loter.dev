import { type Check, checkBrokenFile, checkClaims, checkClosedFile, checkManifest, checkRows, checkStringLimits } from '#contract/conformance';
import { test } from 'bun:test';
import { fixture } from './fixture';
import { useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

// leaves out the checks that read documents, which the engine doesn't write
const checks: [claim: string, check: Check][] = [
    ['has a manifest that readManifest accepts', checkManifest],
    ['claims only the files that the engine opens', checkClaims],
    ['refuses a broken file with an engine error', checkBrokenFile],
    ['lists rows that readRows accepts, each with a key of its own', checkRows],
    ['lists strings within the limits', checkStringLimits],
    ['refuses the calls for a closed file', checkClosedFile],
];

test.each(checks)('gamemaker engine %s', async (_, check) => {
    await check(connect(), fixture);
}, 60000);
