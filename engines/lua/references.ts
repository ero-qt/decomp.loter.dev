import { formatTarget } from '#contract/document';
import type { Reference } from '#contract/engine';
import type { FoundRow } from '../shared/engine';
import { createYielder } from '../shared/yielding';
import { listTokens } from './document';
import type { OpenFile } from './handlers';
import type { SharedNames } from './links';
import { findRowScript } from './rows';

/**
 * Finds the scripts that use a function or require a script, each as 1 user without places. Returns an empty list for a
 * row before the scripts. Gives the worker's message loop a turn between scripts and throws once the signal aborts.
 */
export async function findUsers(
    { fileId, file, row }: FoundRow<OpenFile>,
    readNamesOnce: (file: OpenFile, signal: AbortSignal) => Promise<SharedNames>,
    signal: AbortSignal,
): Promise<Reference[]> {
    if (!findRowScript(file, row.key)) {
        return [];
    }

    const target = formatTarget({ fileId, key: row.key });
    const sharedNames = await readNamesOnce(file, signal);
    const yieldTurn = createYielder(signal);
    const users: Reference[] = [];

    for (const user of file.scripts) {
        await yieldTurn();

        // leaves out the declaration, which is the only token with the target that has a flag
        if (listTokens(fileId, file.rows, user, sharedNames).tokens.some(token => token.target === target && token.flags === 0)) {
            users.push({ user: formatTarget({ fileId, key: file.rows[user.firstRow].key }), ranges: null });
        }
    }

    return users;
}
