import { formatTarget } from '#contract/document';
import type { Reference } from '#contract/engine';
import { createYielder } from '../shared/yielding';
import { type OpenFiles, splitMemberKey } from './describe';
import { findTop, type JavaClass } from './files';
import type { OpenFile } from './handlers';

/** The keys of a symbol and whether the symbol is a member. */
interface SymbolKeys {
    keys: string[];
    isMember: boolean;
}

function hasClass(files: OpenFiles, name: string): boolean {
    return [...files.values()].some(file => file.classes.has(name));
}

/** Lists a row's own key and the keys of its aliases, like a record component's accessor, or no key for a package. */
export function listRowKeys(file: OpenFile, index: number): SymbolKeys {
    const key = file.rowKeys[index];
    if (key.endsWith('/')) {
        return { keys: [], isMember: false };
    }

    return { keys: [...file.keys].filter(([, found]) => found === index).map(([found]) => found), isMember: !file.classes.has(key) };
}

/** Returns the key of a symbol outside the open files and whether the symbol is a member. */
export function readOutsideKey(files: OpenFiles, key: string): SymbolKeys {
    return { keys: [key], isMember: !hasClass(files, key) && splitMemberKey(key) !== undefined };
}

function findClass(files: OpenFiles, name: string): JavaClass | undefined {
    return [...files.values()].find(file => file.classes.has(name))?.classes.get(name);
}

// checks whether a member reference with an owner uses the member of the target's owner, which it does through a class
// that extends the target's owner unless a class on the way declares the member again
function reachesOwner(files: OpenFiles, owner: string, member: string, targetOwner: string): boolean {
    const queue = [owner];
    const seen = new Set(queue);

    while (queue.length > 0) {
        const current = queue.shift()!;
        const found = findClass(files, current);
        if (current === targetOwner) {
            return true;
        }
        if (!found || found.members.some(({ key }) => key === `${current}#${member}`)) {
            continue;
        }

        for (const next of [found.symbols.superName, ...found.symbols.interfaces]) {
            if (next !== undefined && !seen.has(next)) {
                seen.add(next);
                queue.push(next);
            }
        }
    }

    return false;
}

function usesMember(files: OpenFiles, { uses }: JavaClass, keys: string[]): boolean {
    const isOwner = (name: string) => hasClass(files, name);
    const targets = keys.flatMap(key => splitMemberKey(key, isOwner) ?? []);

    return [...uses.members].some(used => {
        // only splits a key that ends like a target because each split parses a descriptor, which takes too long for
        // the hundreds of members a class uses
        if (!targets.some(target => used.endsWith(`#${target.name}#${target.descriptor}`))) {
            return false;
        }

        const member = splitMemberKey(used, isOwner);

        return targets.some(target => {
            const isSame = member !== undefined && member.name === target.name && member.descriptor === target.descriptor;

            return isSame && reachesOwner(files, member.owner, `${member.name}#${member.descriptor}`, target.owner);
        });
    });
}

/**
 * Finds the top classes of the open files whose code uses a symbol, each as 1 user without places. Matches a class by
 * its name and a member by its name, descriptor and owner. Leaves out a class whose top class doesn't have a row. Gives
 * the worker's message loop a turn between classes and throws once the signal aborts.
 */
export async function findUsers(files: OpenFiles, { keys, isMember }: SymbolKeys, signal: AbortSignal): Promise<Reference[]> {
    const yieldTurn = createYielder(signal);
    signal.throwIfAborted();

    const users = new Set<string>();

    for (const [fileId, file] of files) {
        for (const [name, found] of file.classes) {
            await yieldTurn();

            const top = file.keys.get(findTop(file, name));
            const uses = isMember ? usesMember(files, found, keys) : keys.some(key => found.uses.classes.has(key));
            if (uses && top !== undefined) {
                users.add(formatTarget({ fileId, key: top }));
            }
        }
    }

    return [...users].map(user => ({ user, ranges: null }));
}
