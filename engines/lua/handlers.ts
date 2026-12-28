import { ok, unwrap } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { createEngine } from '../shared/engine';
import { createPartQueue } from '../shared/part-queue';
import { createRefusals } from '../shared/refusals';
import type { Decompiled } from './decompiler';
import { describeRow } from './describe';
import { writeScript } from './document';
import { claimsFile, decompileLimitMs, isArchive, maxScriptBytes, openLimitMs, readArchive, readBytecode } from './files';
import { readSharedNames, type SharedNames } from './links';
import manifest from './manifest.json' with { type: 'json' };
import { findUsers } from './references';
import { findRowScript, listRows, type LuaRows } from './rows';
import { listStrings } from './strings';

/** An open file with its rows and scripts. */
export interface OpenFile extends LuaRows {
    name: string;
    /** The text on the file's row, which counts the scripts and functions with a problem. */
    note: string;
    /** The names that the file's scripts share, or `undefined` before the first document or search for users. */
    sharedNames?: SharedNames;
    /**
     * The targets of the scripts that use each row, by the row's target, or `undefined` before the first search for
     * users.
     */
    users?: Map<string, string[]>;
}

// the largest archive that the engine opens, because the engine reads the whole archive into memory
const maxArchiveBytes = 512 * 1024 * 1024;

const refusals = createRefusals('Lua');

/**
 * Returns the Lua engine's handlers, which keep the open files in memory and decompile each compiled script by itself
 * in the worker that `startDecompiler` starts. `scriptLimitMs` limits the time for 1 script and `fileLimitMs` the time
 * for all scripts of a file.
 */
export function createLuaHandlers(
    startDecompiler: () => Worker,
    scriptLimitMs = decompileLimitMs,
    fileLimitMs = openLimitMs,
): EngineHandlers {
    const decompiler = createPartQueue<Decompiled>(startDecompiler, 'its decompiler', 'Lua', scriptLimitMs);

    async function readNamesOnce(file: OpenFile, signal: AbortSignal): Promise<SharedNames> {
        file.sharedNames ??= await readSharedNames(file.scripts, signal);

        return file.sharedNames;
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
            const fileLimitTimer = setTimeout(() => decompiler.expire(fileId), fileLimitMs);
            signal.addEventListener('abort', stopDecompiling, { once: true });

            try {
                const bytes = await file.bytes();
                signal.throwIfAborted();
                const decompile = (script: Uint8Array) => decompiler.run(script, fileId);
                const read = isGame ? await readArchive(name, bytes, decompile, signal) : await readBytecode(name, bytes, decompile);
                const { scripts, resources, note } = unwrap(read);

                return ok({ name, note, ...listRows(scripts, resources) });
            } finally {
                clearTimeout(fileLimitTimer);
                signal.removeEventListener('abort', stopDecompiling);
            }
        },
        close(fileId) {
            decompiler.drop(fileId);

            return ok(undefined);
        },
        async read({ fileId, file, row }, _, signal) {
            return ok(writeScript(fileId, file.rows, findRowScript(file, row.key)!, await readNamesOnce(file, signal)));
        },
        describeRow,
        findUsers: (found, signal) => findUsers(found, readNamesOnce, signal),
        listStrings,
    });
}
