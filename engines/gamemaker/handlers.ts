import { failed, ok, type Reply } from '#contract/reply';
import { writeRows } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { readReply, readVoidReply } from '../shared/dotnet/replies';
import { LoadError, loadOnce, refuseLoadErrors } from '../shared/loading';
import { findDocumentRowReply } from '../shared/refusals';
import { describeTarget } from './describe';
import { writeDocument } from './document';
import { claimsGame, readGame, refusals } from './files';
import manifest from './manifest.json' with { type: 'json' };
import { type GameListing, type GameRows, isBeforeStudio2, listRows, writeNote } from './rows';
import type { GameMakerRuntime } from './runtime';

/** An open game, whose code the runtime keeps. */
interface OpenGame extends GameRows {
    name: string;
    /** The text on the file's row. */
    note: string;
    /** Whether the strings of the game's GML have escapes, which they don't have in GameMaker: Studio 1. */
    hasEscapes: boolean;
}

// the views whose documents the engine writes
const views = manifest.views.map(view => view.id);

/**
 * Returns the GameMaker engine's handlers, which load the runtime with the first game, because `claims` only reads the
 * file's headers. The handlers start with an empty runtime because `dotnet.js` loads once in a process.
 */
export function createGameMakerHandlers(loadRuntime: () => Promise<GameMakerRuntime>): EngineHandlers {
    const games = new Map<number, OpenGame>();

    // turns a failed load into a load error, which the handlers refuse their call with
    const loadExports = loadOnce(async () => {
        const { exports } = await loadRuntime().catch((error: unknown) => {
            throw new LoadError(`The GameMaker engine couldn't load its runtime: ${error instanceof Error ? error.message : error}`);
        });
        exports.Reset();

        return exports;
    });

    function handleGame<Result>(fileId: number, handle: (game: OpenGame) => Result): Result | Reply<never> {
        const game = games.get(fileId);

        return game ? handle(game) : refusals.file(fileId);
    }

    return refuseLoadErrors({
        async claims(_, file) {
            return ok(await claimsGame(file));
        },
        async open(fileId, name, file) {
            const bytes = await readGame(name, file);
            if (bytes.error !== undefined) {
                return bytes;
            }

            const exports = await loadExports();
            const opened = readVoidReply(exports.Open(fileId, name, bytes.value));
            if (opened.error !== undefined) {
                return opened;
            }

            const listing = readReply<GameListing>(exports.List(fileId));
            if (listing.error !== undefined) {
                return listing;
            }

            games.set(fileId, {
                name,
                ...listRows(listing.value),
                note: writeNote(listing.value),
                hasEscapes: !isBeforeStudio2(listing.value),
            });

            return ok(undefined);
        },
        close(fileId) {
            return handleGame(fileId, async () => {
                games.delete(fileId);

                return readVoidReply((await loadExports()).Close(fileId));
            });
        },
        provide(fileId) {
            return handleGame(fileId, () => failed("The GameMaker engine doesn't take other files."));
        },
        list(fileId) {
            return handleGame(fileId, ({ rows, note }) => ok({ ...writeRows(rows), note, missingFiles: [] }));
        },
        read(fileId, key, view) {
            return handleGame(fileId, async game => {
                const row = findDocumentRowReply(game, key, view, views, refusals);
                if (row.error !== undefined) {
                    return row;
                }

                const { entry, functions } = game.codes.get(key)!;
                const source = readReply<string>((await loadExports()).Read(fileId, entry));
                if (source.error !== undefined) {
                    return source;
                }

                return ok(writeDocument(fileId, source.value, game.hasEscapes, row.value, functions));
            });
        },
        describe(target, view) {
            return views.includes(view) ? ok(describeTarget(games, target)) : refusals.view(view);
        },
        resolve() {
            return ok(null);
        },
        findReferences(_, view) {
            return views.includes(view) ? ok([]) : refusals.view(view);
        },
        listStrings(fileId) {
            return handleGame(fileId, () => ok([]));
        },
    });
}
