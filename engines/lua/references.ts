import { formatTarget } from '#contract/document';
import type { Reference } from '#contract/engine';
import { createYielder } from '../shared/yielding';
import type { FoundRow } from './describe';
import { listTokens } from './document';
import type { GlobalFunctions } from './globals';
import type { OpenFile } from './handlers';
import { findRowScript } from './rows';
import { decodeEscapes } from './strings';

/**
 * Finds the scripts that use a function, each as 1 user without places. Returns an empty list for a row that isn't a
 * function's. Gives the worker's message loop a turn between scripts and throws once the signal aborts.
 */
export async function findUsers(
    { fileId, file, index }: FoundRow,
    readGlobals: (file: OpenFile, signal: AbortSignal) => Promise<GlobalFunctions>,
    signal: AbortSignal,
): Promise<Reference[]> {
    const script = findRowScript(file, index);
    if (!script || index === script.firstRow) {
        return [];
    }

    const { nameStart, nameLength } = script.declarations[index - script.firstRow];
    const name = script.text.slice(nameStart, nameStart + nameLength);
    // finds the name with other escapes too, like `T["a\32b"]` for `["a b"] = function()`
    const names = [name, decodeEscapes(name)];
    const target = formatTarget({ fileId, key: file.rows[index].key });
    const globals = await readGlobals(file, signal);
    const yieldTurn = createYielder(signal);
    const users: Reference[] = [];

    for (const user of file.scripts) {
        await yieldTurn();

        // skips the scripts without the function's name because parsing a script takes much longer than a text search
        if (!names.some(shown => user.text.includes(shown)) && !names.some(shown => decodeEscapes(user.text).includes(shown))) {
            continue;
        }

        // leaves out the function's declaration, which is the only token with the target that has a flag
        if (listTokens(fileId, file.rows, user, globals).tokens.some(token => token.target === target && token.flags === 0)) {
            users.push({ user: formatTarget({ fileId, key: file.rows[user.firstRow].key }), ranges: null });
        }
    }

    return users;
}
