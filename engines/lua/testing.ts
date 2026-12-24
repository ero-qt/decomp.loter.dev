import type { Engine } from '#contract/engine';
import { useEngine } from '../shared/testing';
import { findCompileCommand } from './fixture/build';
import { createLuaHandlers } from './handlers';

/**
 * Serves the Lua engine in an in-thread worker during each test of a file and returns the function that connects a
 * test.
 */
export function useLuaEngine(): () => Engine {
    return useEngine(createLuaHandlers, { timeLimitMs: 60000, cancelLimitMs: 10000 });
}

/** Compiles a Lua source to `compiled.luac` with the compiler of the fixture's file of that name. */
export function compileSource(name: string, source: string): File {
    const { stdout } = Bun.spawnSync(findCompileCommand(name, '-', '-'), { stdin: Buffer.from(source) });

    return new File([Uint8Array.from(stdout)], 'compiled.luac');
}
