import { formatTarget, readTokens } from '#contract/document';
import type { Engine } from '#contract/engine';
import { RealWorker } from '#contract/in-thread-worker';
import { findDocumentRow, readRows } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import { startInThreadPartWorker } from '../shared/part-testing';
import { useEngine } from '../shared/testing';
import { zipFile } from '../shared/zip-testing';
import { loadDecompiler } from './decompiler';
import { findCompileCommand } from './fixture/build';
import { createLuaHandlers } from './handlers';

/** Starts the decompiler's worker from its source. */
export function startDecompiler(): Worker {
    return new RealWorker(new URL('part-worker.ts', import.meta.url), { type: 'module' });
}

/** Starts the decompiler in the test's thread, where a test can replace a function of unluac-js. */
export function startInThreadDecompiler(): Worker {
    return startInThreadPartWorker(loadDecompiler);
}

/**
 * Serves the Lua engine in an in-thread worker during each test of a file and returns the function that connects a
 * test. A game only opens once all its scripts are decompiled.
 */
export function useLuaEngine(): () => Engine {
    return useEngine(() => createLuaHandlers(startDecompiler, undefined, 60000), { timeLimitMs: 60000, cancelLimitMs: 10000 });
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

/**
 * Opens a game and returns the text of each script by its path. The text has the function or the script that each
 * linked name points at after the name, like `f<f>()`, `f<main.lua f>()` for a function of another script and
 * `require 'a<a.lua>'` for a script.
 */
export async function readLinks(engine: Engine, entries: Record<string, string | Uint8Array>): Promise<Record<string, string>> {
    const fileId = await engine.open('game.love', packGame(entries));
    const rows = readRows(await engine.list(fileId));
    const paths = rows.map(({ parent, name }) => (parent === -1 ? name : `${rows[parent].name}/${name}`));
    const links: Record<string, string> = {};

    for (const [scriptIndex, script] of rows.entries()) {
        if (script.flags !== flagsOf('', 'document')) {
            continue;
        }

        const document = await engine.read(fileId, script.key, 'lua');
        const uses = readTokens(document).filter(({ kind, flags }) => (kind === 'function' || kind === 'resource') && flags === 0);

        links[paths[scriptIndex]] = uses.reduceRight((text, { start, length, target }) => {
            const index = rows.findIndex(({ key }) => formatTarget({ fileId, key }) === target);
            const owner = findDocumentRow(rows, index)!;
            const names = [owner === scriptIndex && index !== owner ? '' : paths[owner], index === owner ? '' : rows[index].name];

            return `${text.slice(0, start + length)}<${names.join(' ').trim()}>${text.slice(start + length)}`;
        }, document.text.trimEnd());
    }

    return links;
}
