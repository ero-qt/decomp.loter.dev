import { formatTarget } from '#contract/document';
import type { Reference } from '#contract/engine';
import { findDocumentRow } from '#contract/rows';
import { readReply } from '../shared/dotnet/replies';
import { createYielder } from '../shared/yielding';
import { listTokens } from './document';
import { formatGlobalTarget, type FoundGlobal, listEventCodes } from './links';
import { findCode, type FoundRow, globalPrefix, type OpenGame, type RowCode } from './rows';
import type { GameMakerExports } from './runtime';

/** A code entry whose bytecode uses a symbol, as the C# export writes it. */
export interface CodeUser {
    /** The index of the code entry. */
    code: number;
    /** Whether only the entry's GML shows if the entry really uses the symbol. */
    needsCheck: boolean;
}

/** A row whose code can use a symbol. */
interface Candidate {
    key: number;
    code: RowCode;
    needsCheck: boolean;
}

// the most code entries that a search decompiles when the bytecode already shows that they use the symbol
const maxCheckedUsers = 200;

// lists the code entries whose bytecode uses a symbol that all code of the game can use, or none for another row
function readUsers(exports: GameMakerExports, found: FoundRow | FoundGlobal): CodeUser[] {
    const { fileId, file: game } = found;
    // has a value because the game is open and has the entry
    const read = (reply: string) => readReply<CodeUser[]>(reply).value!;

    if ('name' in found) {
        return read(exports.FindGlobalUsers(fileId, found.name));
    }

    const { row } = found;
    const code = findCode(game, row);
    if (code && row.kind === 'variable') {
        const users = read(exports.FindGlobalUsers(fileId, row.name.slice(globalPrefix.length)));

        // checks the code that declares the variable because the declaration isn't a use
        return users.map(user => ({ ...user, needsCheck: user.needsCheck || user.code === code.entry }));
    }
    if (game.globals.get(row.name) !== row) {
        return [];
    }
    if (code) {
        return read(exports.FindUsers(fileId, code.functions.find(declared => declared.row === row)?.entry ?? code.entry));
    }

    return read(exports.FindAssetUsers(fileId, row.name));
}

// lists the rows whose code can use a symbol
function listCandidates(exports: GameMakerExports, found: FoundRow | FoundGlobal): Candidate[] {
    const { file: game } = found;
    if ('row' in found && found.row.kind === 'function' && game.globals.get(found.row.name) !== found.row) {
        // finds a row because each function is below a row with a document
        const key = findDocumentRow(game.rows, found.row.key)!;
        const eventCodes = listEventCodes(game, game.rows[key]);
        const codes = eventCodes.length > 0 ? eventCodes : [[key, game.codes.get(key)!] as const];

        return codes.map(([codeKey, code]) => ({ key: codeKey, code, needsCheck: true }));
    }

    const users = readUsers(exports, found);
    const checksAll = users.length <= maxCheckedUsers;
    const checks = new Map(users.map(({ code, needsCheck }) => [code, needsCheck || checksAll]));

    return [...game.codes].flatMap(([key, code]) => {
        const needsCheck = checks.get(code.entry);

        return needsCheck === undefined ? [] : [{ key, code, needsCheck }];
    });
}

/**
 * Finds the code entries that use a function, a global variable or an asset, each as 1 user without places. Returns an
 * empty list for any other row. Finds the users in the bytecode and checks the GML of each user, or only of the users
 * with `needsCheck` when the symbol has more than `maxCheckedUsers`. Reads the GML of the object's events for a function
 * of an event, because the bytecode of another event only has the function's name as a variable. Gives the worker's
 * message loop a turn between code entries and throws once the signal aborts.
 */
export async function findUsers(exports: GameMakerExports, found: FoundRow | FoundGlobal, signal: AbortSignal): Promise<Reference[]> {
    const { fileId, file: game } = found;
    const target = 'row' in found ? formatTarget({ fileId, key: found.row.key }) : formatGlobalTarget(found);
    const yieldTurn = createYielder(signal);

    // returns whether the document of a code entry's row has a use of the symbol, or false for broken bytecode
    function hasUse(key: number, { entry }: RowCode): boolean {
        const source = readReply<string>(exports.Read(fileId, entry));

        // leaves out the declaration, which is the only token with the target that has a flag
        return source.error === undefined
            && listTokens(fileId, source.value, game, key).tokens.some(token => token.target === target && token.flags === 0);
    }

    const users: Reference[] = [];
    for (const { key, code, needsCheck } of listCandidates(exports, found)) {
        await yieldTurn();

        if (!needsCheck || hasUse(key, code)) {
            users.push({ user: formatTarget({ fileId, key }), ranges: null });
        }
    }

    return users;
}
