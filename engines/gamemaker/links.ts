import { formatTarget, parseTarget } from '#contract/document';
import type { Row } from '#contract/rows';
import type { GmlFunction, UsedName } from './functions';
import { addName, type GameRows, globalPrefix, type OpenGame, type RowCode, type RowNames } from './rows';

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
export function listObjectNames(game: GameRows, row: Row): RowNames {
    const names: RowNames = new Map();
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
 * Finds the row of the function or the asset that a name in a code entry means. Returns `undefined` for a name without
 * a row and for a name that can mean 2 rows or the function of another instance.
 */
export function findNamedRow(
    { token: { text: name }, owner, hasOtherSelf }: UsedName,
    functionRows: Map<GmlFunction, Row>,
    globals: RowNames,
    objectNames: RowNames,
): Row | undefined {
    // the rows that the name can mean, with `null` for a function that the name can't lead to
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

// the part of a target that `formatGlobalTarget` writes for a variable without a row
const globalTarget = new RegExp(`^(\\d+):${RegExp.escape(globalPrefix)}(.+)$`);

/** A global variable of an open game, by its name without `global.`. */
export interface FoundGlobal {
    fileId: number;
    game: OpenGame;
    name: string;
}

/**
 * Writes the target of a global variable, which is the variable's row. The target of a variable without a row is outside
 * the rows and has the file's id and the name.
 */
export function formatGlobalTarget({ fileId, game, name }: FoundGlobal): string {
    const row = game.variables.get(name)?.row;

    return formatTarget(row ? { fileId, key: row.key } : { outside: `${fileId}:${globalPrefix}${name}` });
}

/** Finds the global variable of a target outside the rows, or returns `undefined` for another target or a closed game. */
export function findGlobal(games: Map<number, OpenGame>, target: string): FoundGlobal | undefined {
    const parsed = parseTarget(target);
    const [, fileId, name] = ('outside' in parsed && globalTarget.exec(parsed.outside)) || [];
    const game = games.get(Number(fileId));

    return game && { fileId: Number(fileId), game, name };
}
