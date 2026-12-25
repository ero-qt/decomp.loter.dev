import { parseTarget } from '#contract/document';
import type { Description } from '#contract/engine';
import type { GameRows } from './rows';

/**
 * Describes a row with its name, the name of the row above and a resource's facts. Returns `null` for a target that
 * isn't a row of an open game.
 */
export function describeTarget(games: Map<number, GameRows>, target: string): Description | null {
    const parsed = parseTarget(target);
    if (!('fileId' in parsed)) {
        return null;
    }

    const game = games.get(parsed.fileId);
    const row = game?.rows[parsed.key];
    if (!game || !row) {
        return null;
    }

    return { text: row.name, container: game.rows[row.parent]?.name ?? null, facts: game.facts.get(row.key) ?? [], missingFile: null };
}
