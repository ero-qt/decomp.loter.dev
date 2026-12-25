import { parseTarget } from '#contract/document';
import type { Description } from '#contract/engine';
import { readReply } from '../shared/dotnet/replies';
import { findDeclaration } from './document';
import type { FoundGlobal } from './links';
import { findCode, type FoundRow, globalPrefix, type OpenGame } from './rows';
import type { GameMakerExports } from './runtime';

/** Finds the row of a row target, or returns `undefined` for another target or a row that no open game has. */
export function findTargetRow(games: Map<number, OpenGame>, target: string): FoundRow | undefined {
    const parsed = parseTarget(target);
    if (!('fileId' in parsed)) {
        return undefined;
    }

    const { fileId, key } = parsed;
    const game = games.get(fileId);
    const row = game?.rows[key];

    return game && row && { fileId, game, row };
}

/**
 * Describes a function with its declaration in the GML, or with its name when the GML doesn't have a declaration, like
 * for a script of GameMaker: Studio 1. Describes any other row with its name and a resource with its facts too. The
 * container is the row above.
 */
export async function describeRow({ fileId, game, row }: FoundRow, loadExports: () => Promise<GameMakerExports>): Promise<Description> {
    const code = row.kind === 'function' ? findCode(game, row) : undefined;
    let declaration: string | undefined;
    if (code?.functions.some(declared => declared.row === row)) {
        const source = readReply<string>((await loadExports()).Read(fileId, code.entry));
        declaration = source.error === undefined ? findDeclaration(source.value, game.hasEscapes, code.functions, row) : undefined;
    }

    return {
        text: declaration ?? row.name,
        container: game.rows[row.parent]?.name ?? null,
        facts: game.facts.get(row.key) ?? [],
        missingFile: null,
    };
}

/** Describes a global variable without a row, with the count of the code entries that set it when more than 1 does. */
export function describeGlobal({ game, name }: FoundGlobal): Description {
    const setterCount = game.variables.get(name)?.setterCount ?? 0;

    return {
        text: `${globalPrefix}${name}`,
        container: null,
        facts: setterCount > 1 ? [['set in', `${setterCount} code entries`]] : [],
        missingFile: null,
    };
}
