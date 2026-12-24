import { failed, ok, type Reply } from '#contract/reply';
import { writeRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { UnluacError, type UnluacRichResult } from 'unluac-js';
import { loadOnce, refuseLoadErrors } from '../shared/loading';
import { readStartHex } from '../shared/magic';
import { createRefusals, findDocumentRowReply } from '../shared/refusals';
import { describeTarget, findTargetRow } from './describe';
import { type Declaration, findDeclarations, writeScript } from './document';
import manifest from './manifest.json' with { type: 'json' };
import { listRows, type LuaRows } from './rows';
import { listStrings } from './strings';
import { loadUnluac } from './unluac';

/** An open file with its decompiled text, its rows and the declaration of each row's function in the text. */
export interface OpenFile extends LuaRows {
    name: string;
    text: string;
    declarations: Declaration[];
    /** The bytecode's format as unluac-js writes it, like `lua5.1` or `luajit`. */
    dialect: UnluacRichResult['dialect'];
    /** The text on the file's row, which counts the functions with an error in the decompiled text. */
    note: string;
}

// the length of the longer magic, which is Lua's
const magicSize = 4;
// the largest file that the engine opens, because the decompiler needs about 110 MB of memory for each MB of a file and
// took 80 seconds for a file of 30 MB
const maxFileBytes = 16 * 1024 * 1024;

// the views whose documents the engine writes
const views = manifest.views.map(view => view.id);

const refusals = createRefusals('Lua');

// writes the note of the functions that have an error in the text because Lua can't express their bytecode
function writeNote({ failedProtos }: UnluacRichResult): string {
    if (failedProtos.length === 0) {
        return '';
    }

    return failedProtos.length === 1 ? "1 function isn't complete." : `${failedProtos.length} functions aren't complete.`;
}

/** Returns the Lua engine's handlers, which keep the open files in memory. */
export function createLuaHandlers(): EngineHandlers {
    const files = new Map<number, OpenFile>();
    const loadDecompiler = loadOnce(loadUnluac);

    function handleFile<Value>(fileId: number, handle: (file: OpenFile) => Reply<Value>): Reply<Value> {
        const file = files.get(fileId);

        return file ? handle(file) : refusals.file(fileId);
    }

    return refuseLoadErrors({
        async claims(_, file) {
            const start = await readStartHex(file, magicSize);

            return ok(manifest.magics.some(magic => start.startsWith(magic)));
        },
        async open(fileId, name, file) {
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            const decompile = await loadDecompiler();
            let result: UnluacRichResult;
            try {
                result = await decompile(await file.bytes());
            } catch (error) {
                // throws any other error because the decompiler's memory stays broken for the next file after a crash
                if (error instanceof UnluacError) {
                    return failed(`The engine can't read ${name}: ${error.message}`);
                }

                throw error;
            }

            const { source: text, dialect, protos } = result;
            const listed = listRows(name, protos);
            files.set(fileId, { name, text, dialect, note: writeNote(result), ...listed, declarations: findDeclarations(text, listed) });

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
        read(fileId, key, view) {
            return handleFile(fileId, file => {
                const row = findDocumentRowReply(file, key, view, views, refusals);

                return row.error === undefined ? ok(writeScript(fileId, file)) : row;
            });
        },
        describe(target, view) {
            return views.includes(view) ? ok(describeTarget(files, target)) : refusals.view(view);
        },
        resolve(target) {
            return ok(findTargetRow(files, target) ? target : null);
        },
        // returns an empty list because unluac-js doesn't give the places that use a function
        findReferences(_, view) {
            return views.includes(view) ? ok([]) : refusals.view(view);
        },
        listStrings(fileId) {
            return handleFile(fileId, file => ok(listStrings(fileId, file)));
        },
    });
}
