import { formatTarget } from '#contract/document';
import type { Reference } from '#contract/engine';
import type { Row } from '#contract/rows';
import { readReply } from '../shared/dotnet/replies';
import { createYielder } from '../shared/yielding';
import type { FoundRow } from './describe';
import { listTokens } from './document';
import type { OpenGame } from './handlers';
import { listEventCodes } from './links';
import { findCodeKey, type RowCode } from './rows';
import type { GameMakerExports } from './runtime';

/** A code entry whose bytecode uses a function, as the C# export writes it. */
export interface FunctionUser {
    /** The index of the code entry. */
    code: number;
    /** Whether only the entry's GML shows if the entry really uses the function. */
    needsCheck: boolean;
}

/** A row whose code can use a function. */
interface Candidate {
    key: number;
    code: RowCode;
    needsCheck: boolean;
}

// the most code entries that a search decompiles when the bytecode already shows that they use the function
const maxCheckedUsers = 200;

// lists the rows whose code can use the function of a row
function listCandidates(exports: GameMakerExports, fileId: number, game: OpenGame, row: Row): Candidate[] {
    const codeKey = findCodeKey(game, row);
    const code = game.codes.get(codeKey)!;

    if (game.globals.get(row.name) !== row) {
        const eventCodes = listEventCodes(game, game.rows[codeKey]);
        const codes = eventCodes.length > 0 ? eventCodes : [[codeKey, code] as const];

        return codes.map(([key, userCode]) => ({ key, code: userCode, needsCheck: true }));
    }

    const entry = code.functions.find(declared => declared.row === row)?.entry ?? code.entry;
    // has a value because the game is open and has the entry
    const users = readReply<FunctionUser[]>(exports.FindUsers(fileId, entry)).value!;
    const checksAll = users.length <= maxCheckedUsers;
    const checks = new Map(users.map(({ code: user, needsCheck }) => [user, needsCheck || checksAll]));

    return [...game.codes].flatMap(([key, userCode]) => {
        const needsCheck = checks.get(userCode.entry);

        return needsCheck === undefined ? [] : [{ key, code: userCode, needsCheck }];
    });
}

/**
 * Finds the code entries that use a function, each as 1 user without places. Returns an empty list for a row that isn't
 * a function. Finds the users of a global function in the bytecode and checks the GML of each user, or only of the
 * users with `needsCheck` when the function has more than `maxCheckedUsers`. Reads the GML of the object's events for
 * an event's function, because the bytecode of another event only has the function's name as a variable. Gives the
 * worker's message loop a turn between code entries and throws once the signal aborts.
 */
export async function findUsers(exports: GameMakerExports, { fileId, game, row }: FoundRow, signal: AbortSignal): Promise<Reference[]> {
    if (row.kind !== 'function') {
        return [];
    }

    const target = formatTarget({ fileId, key: row.key });
    const yieldTurn = createYielder(signal);

    // returns whether the document of a code entry's row has a use of the function, or false for broken bytecode
    function hasUse(key: number, { entry }: RowCode): boolean {
        const source = readReply<string>(exports.Read(fileId, entry));

        // leaves out the declaration, which is the only token with the target that has a flag
        return source.error === undefined
            && listTokens(fileId, source.value, game, key).tokens.some(token => token.target === target && token.flags === 0);
    }

    const users: Reference[] = [];
    for (const { key, code, needsCheck } of listCandidates(exports, fileId, game, row)) {
        await yieldTurn();

        if (!needsCheck || hasUse(key, code)) {
            users.push({ user: formatTarget({ fileId, key }), ranges: null });
        }
    }

    return users;
}
