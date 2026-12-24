import type { Engine } from '#contract/engine';
import { useEngine } from '../shared/testing';
import { createLuaHandlers } from './handlers';

/**
 * Serves the Lua engine in an in-thread worker during each test of a file and returns the function that connects a
 * test.
 */
export function useLuaEngine(): () => Engine {
    return useEngine(createLuaHandlers, { timeLimitMs: 60000, cancelLimitMs: 10000 });
}
