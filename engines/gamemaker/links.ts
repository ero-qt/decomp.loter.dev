import type { Row } from '#contract/rows';
import type { GmlFunction, UsedName } from './functions';
import { addName, type FunctionNames, type GameRows, type RowCode } from './rows';

/** Lists the codes of all events of an event row's object, or an empty list for the row of other code. */
export function listEventCodes({ rows, codes }: GameRows, { parent }: Row): [key: number, code: RowCode][] {
    if (rows[parent]?.kind !== 'class') {
        return [];
    }

    const events: [key: number, code: RowCode][] = [];
    // stops at the next object, whose row is below the same folder as the object's row
    for (let key = parent + 1; key < rows.length && rows[key].parent >= parent; key++) {
        const code = codes.get(key);
        if (code) {
            events.push([key, code]);
        }
    }

    return events;
}

/** Lists the functions that the other events of the row's object declare for the whole object. */
export function listObjectNames(game: GameRows, row: Row): FunctionNames {
    const names: FunctionNames = new Map();
    // reads each code entry once because 2 events can share an entry, also the row's own
    const read = new Set([game.codes.get(row.key)!.entry]);

    for (const [, { entry, functions }] of listEventCodes(game, row)) {
        if (!read.has(entry)) {
            read.add(entry);
            for (const declared of functions.filter(({ isOutermost }) => isOutermost)) {
                addName(names, declared.row);
            }
        }
    }

    return names;
}

/**
 * Finds the row of the function that a name in a code entry means. Returns `undefined` for a local variable, for a name
 * without a function and for a name that can mean 2 functions or the function of another instance.
 */
export function findFunction(
    { token: { text: name }, owner, hasOtherSelf }: UsedName,
    functionRows: Map<GmlFunction, Row>,
    globals: FunctionNames,
    objectNames: FunctionNames,
): Row | undefined {
    if (owner.locals.has(name)) {
        return undefined;
    }

    // the rows of the functions that the name can mean, with `null` for a function that the name can't lead to
    const found = new Set<Row | null>();
    const global = globals.get(name);
    if (global !== undefined) {
        found.add(global);
    }

    // whether the code around the name runs for the same instance or struct as the code of `current`
    let hasSameSelf = !hasOtherSelf;
    for (let current: GmlFunction | null = owner; current; current = current.outer) {
        const declared = current.functions.get(name);
        if (declared !== undefined) {
            const row = declared && functionRows.get(declared);
            found.add(row && (row === global || hasSameSelf) ? row : null);
        }

        // a function that a script declares runs for the instance that calls the function and not for the script
        const isGlobal = current.outer?.outer === null && current.isDeclared && globals.has(current.name!.text);
        hasSameSelf &&= !current.hasOtherSelf && !isGlobal;
    }

    const objectFunction = objectNames.get(name);
    if (objectFunction !== undefined) {
        found.add(hasSameSelf ? objectFunction : null);
    }

    const [row] = found;

    return found.size === 1 && row ? row : undefined;
}
