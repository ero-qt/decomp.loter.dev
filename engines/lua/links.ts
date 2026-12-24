import { createYielder } from '../shared/yielding';
import { type NamePath, type Names, readNames } from './names';
import { type ListedScript, listFunctionRows } from './rows';

/** A script that other scripts can require. */
export interface SharedScript {
    /** The index of the script's row. */
    row: number;
    result: NamePath;
}

/** The names that a file's scripts share, each only with the paths that lead to a value. */
export interface SharedNames {
    /** The path of a script in the archive, like `hump/timer.lua` -> the script. */
    scripts: Map<string, SharedScript>;
    /**
     * The `globalKey` of each path that gets a value in a script -> the script's path, or `null` when the scripts give
     * it more than 1 value.
     */
    globals: Map<string, NamePath | null>;
}

// the most paths that a search for a function follows, because 2 scripts can require each other and a path can be its
// own value
const maxFollowedPaths = 100;

// the global functions of Lua 5.1 to 5.4 and LuaJIT, without the ones in tables
const luaFunctions = [
    'assert',
    'collectgarbage',
    'dofile',
    'error',
    'gcinfo',
    'getfenv',
    'getmetatable',
    'ipairs',
    'load',
    'loadfile',
    'loadstring',
    'module',
    'newproxy',
    'next',
    'pairs',
    'pcall',
    'print',
    'rawequal',
    'rawget',
    'rawlen',
    'rawset',
    'require',
    'select',
    'setfenv',
    'setmetatable',
    'tonumber',
    'tostring',
    'type',
    'unpack',
    'warn',
    'xpcall',
];

// the `globalKey` of each function that moves the globals of a script into a table
const tableFunctionKeys: NamePath['globalKey'][] = ['"module"', '"setfenv"'];

// removes the paths of a script that don't lead to a value from their bases
function removeUnusedPaths(paths: Names['paths']) {
    // starts at the end because a field is after its base
    for (const { base, name, values, fields } of [...paths.keys()].reverse()) {
        if (values.length === 0 && fields.size === 0) {
            base?.fields.delete(name);
        }
    }
}

/**
 * Reads the names that a file's scripts share. Returns none for a file with 1 script. Gives the worker's message loop a
 * turn between scripts and throws once the signal aborts.
 */
export async function readSharedNames(listed: ListedScript[], signal: AbortSignal): Promise<SharedNames> {
    const scripts: SharedNames['scripts'] = new Map();
    // starts with the functions of Lua itself as more than 1 value because a script that replaces one, like a test with
    // its own `require`, doesn't replace the function in each script
    const globals: SharedNames['globals'] = new Map(luaFunctions.map(name => [JSON.stringify(name), null]));
    if (listed.length === 1) {
        return { scripts, globals };
    }

    const yieldTurn = createYielder(signal);

    for (const script of listed) {
        await yieldTurn();

        const { paths, result } = readNames(script.text, listFunctionRows(script));
        scripts.set(script.path, { row: script.firstRow, result });

        const sharesGlobals = ![...paths].some(([{ globalKey }, uses]) => uses.length > 0 && tableFunctionKeys.includes(globalKey));
        for (const path of paths.keys()) {
            if (sharesGlobals && path.globalKey !== null && path.values.length > 0) {
                globals.set(path.globalKey, path.values.length === 1 && !globals.has(path.globalKey) ? path : null);
            }
        }

        removeUnusedPaths(paths);
    }

    return { scripts, globals };
}

/** Finds the script that `require` loads by a name, like `hump/timer.lua` or `hump/timer/init.lua` by `hump.timer`. */
export function findRequiredScript({ scripts }: SharedNames, name: string): SharedScript | undefined {
    // skips a name with a replacement character because different bytes decode to the character
    if (name.includes('\ufffd')) {
        return undefined;
    }

    const path = name.replaceAll('.', '/');

    return scripts.get(`${path}.lua`) ?? scripts.get(`${path}/init.lua`);
}

/**
 * Finds the row of the function that a path leads to, also through other paths and the results of required scripts.
 * Returns `undefined` for a path with an unknown value or with more than 1 value on the way.
 */
export function findFunctionRow(path: NamePath, names: SharedNames): number | undefined {
    const { globals } = names;
    let followedCount = 0;

    // finds the path that has the value of a path, or returns `null` or `undefined` for a path that ends the search
    function findNext({ base, name, globalKey, values }: NamePath): NamePath | null | undefined {
        followedCount++;
        if (followedCount > maxFollowedPaths || values.length > 1) {
            return undefined;
        }

        if (values.length === 1) {
            const [value] = values;
            if (value.kind === 'path') {
                return value.path;
            }

            return value.kind === 'script' ? findRequiredScript(names, value.name)?.result : undefined;
        }

        const shared = globalKey === null ? undefined : globals.get(globalKey);
        if (shared !== undefined) {
            return shared;
        }

        // looks for the field in each path that has the value of the base
        for (let table = base && findNext(base); table; table = findNext(table)) {
            const field = table.fields.get(name) ?? (table.globalKey === null ? undefined : globals.get(table.globalKey + JSON.stringify(name)));
            if (field !== undefined) {
                return field;
            }
        }

        return undefined;
    }

    for (let found: NamePath | null | undefined = path; found; found = findNext(found)) {
        const [value] = found.values;
        if (found.values.length === 1 && value.kind === 'function') {
            return value.row;
        }
    }

    return undefined;
}
