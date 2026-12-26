import { failed, ok, type Reply } from '#contract/reply';
import { writeRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { loadOnce } from '../shared/loading';
import { createRefusals, findDocumentRowReply, refuseEngineErrors } from '../shared/refusals';
import { describeTarget, findTargetRow } from './describe';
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
}

// the largest archive that the engine opens, because the engine reads the whole archive into memory
const maxArchiveBytes = 512 * 1024 * 1024;

// the views whose documents the engine writes
const views = manifest.views.map(view => view.id);

const refusals = createRefusals('Lua');

/**
 * Returns the Lua engine's handlers, which keep the open files in memory and load the decompiler with the first
 * compiled script.
 */
export function createLuaHandlers(load = loadUnluac): EngineHandlers {
    const files = new Map<number, OpenFile>();
    const loadDecompiler = loadOnce(load);

    function handleFile<Result>(fileId: number, handle: (file: OpenFile) => Result): Result | Reply<never> {
        const file = files.get(fileId);

        return file ? handle(file) : refusals.file(fileId);
    }

    async function readNamesOnce(file: OpenFile, signal: AbortSignal): Promise<SharedNames> {
        file.sharedNames ??= await readSharedNames(file.scripts, signal);

        return file.sharedNames;
    }

    return refuseEngineErrors({
        async claims(name, file) {
            return ok(await claimsFile(name, file));
        },
        async open(fileId, name, file, signal) {
            const isGame = await isArchive(name, file);
            const maxFileBytes = isGame ? maxArchiveBytes : maxScriptBytes;
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            const bytes = await file.bytes();
            const read = isGame ? await readArchive(name, bytes, loadDecompiler, signal) : await readBytecode(name, bytes, loadDecompiler);
            if (read.error !== undefined) {
                return read;
            }

            const { scripts, resources, note } = read.value;
            files.set(fileId, { name, note, ...listRows(scripts, resources) });

            return ok(undefined);
        },
        close(fileId) {
            return handleFile(fileId, () => {
                files.delete(fileId);

                return ok(undefined);
            });
        },
        provide(fileId) {
            return handleFile(fileId, () => failed("The Lua engine doesn't take other files."));
        },
        list(fileId) {
            return handleFile(fileId, ({ rows, note }) => ok({ ...writeRows(rows), note, missingFiles: [] }));
        },
        read(fileId, key, view, signal) {
            return handleFile(fileId, async file => {
                const row = findDocumentRowReply(file, key, view, views, refusals);
                if (row.error !== undefined) {
                    return row;
                }

                return ok(writeScript(fileId, file.rows, findRowScript(file, key)!, await readNamesOnce(file, signal)));
            });
        },
        describe(target, view) {
            return views.includes(view) ? ok(describeTarget(files, target)) : refusals.view(view);
        },
        resolve(target) {
            return ok(findTargetRow(files, target) ? target : null);
        },
        async findReferences(target, view, signal) {
            if (!views.includes(view)) {
                return refusals.view(view);
            }

            const found = findTargetRow(files, target);

            return ok(found ? await findUsers(found, readNamesOnce, signal) : []);
        },
        listStrings(fileId) {
            return handleFile(fileId, file => ok(listStrings(fileId, file)));
        },
    });
}
