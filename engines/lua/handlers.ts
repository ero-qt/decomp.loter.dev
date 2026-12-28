import { ok, unwrap } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { createEngine } from '../shared/engine';
import { loadOnce } from '../shared/loading';
import { createRefusals } from '../shared/refusals';
import { describeRow } from './describe';
import { writeScript } from './document';
import { claimsFile, isArchive, maxScriptBytes, readArchive, readBytecode } from './files';
import { readSharedNames, type SharedNames } from './links';
import manifest from './manifest.json' with { type: 'json' };
import { findUsers } from './references';
import { findRowScript, listRows, type LuaRows } from './rows';
import { listStrings } from './strings';
import { loadUnluac } from './unluac';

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
 * Returns the Lua engine's handlers, which keep the open files in memory and load the decompiler with the first
 * compiled script.
 */
export function createLuaHandlers(load = loadUnluac): EngineHandlers {
    const loadDecompiler = loadOnce(load);

    async function readNamesOnce(file: OpenFile, signal: AbortSignal): Promise<SharedNames> {
        file.sharedNames ??= await readSharedNames(file.scripts, signal);

        return file.sharedNames;
    }

    return createEngine<OpenFile>({
        refusals,
        views: manifest.views,
        claims: claimsFile,
        async open(_, name, file, signal) {
            const isGame = await isArchive(name, file);
            const maxFileBytes = isGame ? maxArchiveBytes : maxScriptBytes;
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            const bytes = await file.bytes();
            const read = isGame ? await readArchive(name, bytes, loadDecompiler, signal) : await readBytecode(name, bytes, loadDecompiler);
            const { scripts, resources, note } = unwrap(read);

            return ok({ name, note, ...listRows(scripts, resources) });
        },
        async read({ fileId, file, row }, _, signal) {
            return ok(writeScript(fileId, file.rows, findRowScript(file, row.key)!, await readNamesOnce(file, signal)));
        },
        describeRow,
        findUsers: (found, signal) => findUsers(found, readNamesOnce, signal),
        listStrings,
    });
}
