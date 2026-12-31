import { ok, unwrap } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { readReply, readVoidReply } from '../shared/dotnet/replies';
import { loadExportsOnce, useSettings } from '../shared/dotnet/runtime';
import { createEngine } from '../shared/engine';
import { describeGlobal, describeRow } from './describe';
import { writeDocument } from './document';
import { claimsGame, readGame, refusals } from './files';
import { findGlobal } from './links';
import manifest from './manifest.json' with { type: 'json' };
import { findUsers } from './references';
import { type GameListing, isBeforeStudio2, listRows, type OpenGame, writeNote } from './rows';
import type { GameMakerRuntime } from './runtime';
import { type CodeStrings, listStrings } from './strings';

/**
 * Returns the GameMaker engine's handlers, which load the runtime with the first game, because `claims` only reads the
 * file's headers. The handlers start with an empty runtime and the default settings because `dotnet.js` loads once in a
 * process.
 */
export function createGameMakerHandlers(loadRuntime: () => Promise<GameMakerRuntime>): EngineHandlers {
    const games = new Map<number, OpenGame>();
    const loadExports = loadExportsOnce(loadRuntime, 'GameMaker');
    const { configure, useExports } = useSettings(loadExports, manifest.settings.properties, (exports, settings) => {
        exports.Configure(settings.braceOnSameLine, settings.removeSingleLineBraces, settings.enumDeclarations, settings.warnings);
    });

    return createEngine({
        refusals,
        views: manifest.views,
        files: games,
        claims: (_, file) => claimsGame(file),
        async open(fileId, name, file) {
            const bytes = unwrap(await readGame(name, file));
            const exports = await useExports();
            unwrap(readVoidReply(exports.Open(fileId, name, bytes)));
            const listing = unwrap(readReply<GameListing>(exports.List(fileId)));

            return ok({ name, ...listRows(listing), note: writeNote(listing), hasEscapes: !isBeforeStudio2(listing) });
        },
        configure,
        async close(fileId) {
            return readVoidReply((await useExports()).Close(fileId));
        },
        async read({ fileId, file: game, row: { key } }) {
            const source = unwrap(readReply<string>((await useExports()).Read(fileId, game.codes.get(key)!.entry)));

            return ok(writeDocument(fileId, source, game, key));
        },
        describeRow: found => describeRow(found, useExports),
        findUsers: async (found, signal) => findUsers(await useExports(), found, signal),
        describeOutside(text) {
            const global = findGlobal(games, text);

            return global ? describeGlobal(global) : null;
        },
        async findOutsideUsers(text, signal) {
            const global = findGlobal(games, text);

            return global ? findUsers(await useExports(), global, signal) : [];
        },
        async listStrings(fileId, game) {
            const strings = unwrap(readReply<CodeStrings[]>((await useExports()).ListStrings(fileId)));

            return listStrings(fileId, game, strings);
        },
    });
}
