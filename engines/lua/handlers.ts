import { ok, unwrap } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { createEngine } from '../shared/engine';
import { createPartQueue } from '../shared/part-queue';
import { createRefusals } from '../shared/refusals';
import { waitAtMost } from '../shared/waiting';
import type { Decompiled } from './decompiler';
import { describeRow } from './describe';
import { writeScript } from './document';
import { claimsFile, createWaitingScript, decompileLimitMs, isArchive, maxScriptBytes, readArchive, readBytecode } from './files';
import { readSharedNames } from './links';
import manifest from './manifest.json' with { type: 'json' };
import { OpenFile, readNamesOnce } from './open-file';
import { findUsers } from './references';
import { findRowScript } from './rows';
import { listStrings } from './strings';

// the largest archive that the engine opens, because the engine reads the whole archive into memory
const maxArchiveBytes = 512 * 1024 * 1024;
// the time that the decompiler gets before an archive opens or a document is written without the scripts that wait
const partialWaitMs = 500;

const refusals = createRefusals('Lua');

/**
 * Returns the Lua engine's handlers, which keep the open files in memory and decompile each compiled script by itself
 * in the worker that `startDecompiler` starts. An archive opens before its scripts are decompiled. `scriptLimitMs`
 * limits the time for 1 script and `waitMs` the time that a call waits for the scripts.
 */
export function createLuaHandlers(startDecompiler: () => Worker, scriptLimitMs = decompileLimitMs, waitMs = partialWaitMs): EngineHandlers {
    const decompiler = createPartQueue<Decompiled>(startDecompiler, 'its decompiler', 'Lua', scriptLimitMs);

    async function openArchive(fileId: number, name: string, bytes: Uint8Array, signal: AbortSignal): Promise<OpenFile> {
        const file = new OpenFile(name, unwrap(await readArchive(name, bytes, signal)), bytecode => decompiler.run(bytecode, fileId));
        const parts = file.decompileScripts();

        // throws when the decompiler doesn't load, which rejects the outcomes
        await Promise.race([Promise.all(parts.map(({ outcome }) => outcome)), decompiler.waitForLoad()]);
        await waitAtMost(Promise.all(parts.map(({ finished }) => finished)), waitMs, signal);

        return file;
    }

    async function openBytecode(fileId: number, name: string, bytes: Uint8Array): Promise<OpenFile> {
        const run = (bytecode: Uint8Array) => decompiler.run(bytecode, fileId);
        const { outcome, hurry } = run(bytes);
        hurry();

        return new OpenFile(name, unwrap(readBytecode(name, bytes.length, await outcome)), run);
    }

    return createEngine<OpenFile>({
        refusals,
        views: manifest.views,
        claims: claimsFile,
        async open(fileId, name, file, signal) {
            const isGame = await isArchive(name, file);
            const maxFileBytes = isGame ? maxArchiveBytes : maxScriptBytes;
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            const stopDecompiling = () => decompiler.drop(fileId);
            signal.addEventListener('abort', stopDecompiling, { once: true });

            try {
                const bytes = await file.bytes();
                signal.throwIfAborted();

                return ok(await (isGame ? openArchive(fileId, name, bytes, signal) : openBytecode(fileId, name, bytes)));
            } finally {
                signal.removeEventListener('abort', stopDecompiling);
            }
        },
        close(fileId) {
            decompiler.drop(fileId);

            return ok(undefined);
        },
        async read({ fileId, file, row: { key } }, _, signal) {
            const { path } = findRowScript(file.listing, key)!;
            await file.waitForDocument(path, waitMs, signal);

            const { listing } = file;
            const listed = findRowScript(listing, key)!;
            const isPartial = file.isWaiting(path);
            // replaces the reason in the text of a script that the decompiler didn't load for before
            const script = isPartial ? { ...listed, ...createWaitingScript(listed.name, listed.bytecode!) } : listed;
            // only links inside the script while other scripts wait, because `readNamesOnce` takes seconds for a large
            // game and the page reads the document again after the last script anyway
            const sharedNames = await (listing.isPartial ? readSharedNames([script], signal) : readNamesOnce(listing, signal));

            return ok({ ...writeScript(fileId, listing.rows, script, sharedNames), isPartial });
        },
        describeRow,
        findUsers,
        listStrings: (fileId, { listing }) => listStrings(fileId, listing),
    });
}
