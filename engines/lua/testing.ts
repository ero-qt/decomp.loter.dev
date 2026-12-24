import type { Engine } from '#contract/engine';
import { useEngine } from '../shared/testing';
import { zipFile } from '../shared/zip-testing';
import { findCompileCommand } from './fixture/build';
import { createLuaHandlers } from './handlers';

/**
 * Serves the Lua engine in an in-thread worker during each test of a file and returns the function that connects a
 * test.
 */
export function useLuaEngine(): () => Engine {
    return useEngine(() => createLuaHandlers(), { timeLimitMs: 60000, cancelLimitMs: 10000 });
}

/** Compiles a Lua source to `compiled.luac` with the compiler of the fixture's file of that name. */
export function compileSource(name: string, source: string): File {
    const { stdout } = Bun.spawnSync(findCompileCommand(name, '-', '-'), { stdin: Buffer.from(source) });

    return new File([Uint8Array.from(stdout)], 'compiled.luac');
}

/**
 * Compiles a Lua source to LuaJIT bytecode and replaces the instruction for `list[key]` with the instruction's raw
 * variant, which Lua can't express.
 */
export async function breakReads(source: string): Promise<File> {
    const bytes = Buffer.from(await compileSource('shapes-jit.luac', source).bytes()).toString('latin1');

    return new File([Buffer.from(bytes.replaceAll('\x38\x02\x01\x00', '\x3b\x02\x01\x00'), 'latin1')], 'damaged.luac');
}

/** Writes another source name of the same length into the debug information of a fixture's file. */
export async function replaceSourceName(file: File, name: string): Promise<File> {
    const text = Buffer.from(await file.bytes()).toString('latin1');

    return new File([Buffer.from(text.replaceAll('@shapes.lua', name), 'latin1')], 'compiled.luac');
}

/** Packs a text or bytes for each path into `game.love`, which is a zip file like any LÖVE game. */
export function packGame(entries: Record<string, string | Uint8Array>): File {
    const encoder = new TextEncoder();
    const packed = Object.entries(entries).map(([name, content]) => {
        return { name, bytes: typeof content === 'string' ? encoder.encode(content) : content };
    });

    return new File([zipFile(packed)], 'game.love');
}
