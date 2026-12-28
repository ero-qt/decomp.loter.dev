import { formatTarget } from '#contract/document';
import type { Reference } from '#contract/engine';
import type { FoundRow } from '../shared/engine';
import { createYielder } from '../shared/yielding';
import { listTokens } from './document';
import type { OpenFile } from './handlers';
import type { SharedNames } from './links';
import { findRowScript } from './rows';

// lists the targets of the scripts that use each function or require each script, by the target of the used row
async function listUsers(fileId: number, file: OpenFile, sharedNames: SharedNames, signal: AbortSignal): Promise<Map<string, string[]>> {
    const yieldTurn = createYielder(signal);
    const users = new Map<string, string[]>();

    for (const script of file.scripts) {
        await yieldTurn();

        // leaves out the declarations, which are the only tokens with a flag, and the locals because `findUsers`
        // only looks up rows
        const uses = listTokens(fileId, file.rows, script, sharedNames).tokens.filter(({ kind, flags }) => {
            return flags === 0 && kind !== 'local' && kind !== 'parameter';
        });

        const user = formatTarget({ fileId, key: file.rows[script.firstRow].key });

        for (const target of new Set(uses.map(token => token.target!))) {
            const found = users.get(target) ?? [];
            found.push(user);
            users.set(target, found);
        }
    }

    return users;
}

/**
 * Finds the scripts that use a function or require a script, each as 1 user without places. Returns an empty list for a
 * row before the scripts. Reads the scripts on the first search in a file and keeps their users with the file, because
 * each search otherwise parses every script again. Gives the worker's message loop a turn between scripts and throws
 * once the signal aborts.
 */
export async function findUsers(
    { fileId, file, row }: FoundRow<OpenFile>,
    readNamesOnce: (file: OpenFile, signal: AbortSignal) => Promise<SharedNames>,
    signal: AbortSignal,
): Promise<Reference[]> {
    if (!findRowScript(file, row.key)) {
        return [];
    }

    file.users ??= await listUsers(fileId, file, await readNamesOnce(file, signal), signal);
    const users = file.users.get(formatTarget({ fileId, key: row.key })) ?? [];

    return users.map(user => ({ user, ranges: null }));
}
