import { parseTarget } from '#contract/document';
import type { Description } from '#contract/engine';
import type { Row } from '#contract/rows';
import { readReply } from '../shared/dotnet/replies';
import { findDeclaration } from './document';
import type { OpenGame } from './handlers';
import { findCodeKey } from './rows';
import type { GameMakerExports } from './runtime';

/** A row of an open game. */
export interface FoundRow {
    fileId: number;
    game: OpenGame;
    row: Row;
}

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
    const code = row.kind === 'function' ? game.codes.get(findCodeKey(game, row)) : undefined;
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
