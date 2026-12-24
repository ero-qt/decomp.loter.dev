import { createYielder } from '../shared/yielding';
import { readNames } from './names';
import { type ListedScript, listFunctionRows } from './rows';

/**
 * The global names and fields that get a value in a file's scripts, like `love.draw`. Each `globalKey` of a `NamePath`
 * has the index of its function's row, or `null` when the path gets another value or more than 1 value.
 */
export type GlobalFunctions = Map<string, number | null>;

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

/**
 * Lists the global functions of a file's scripts. Gives the worker's message loop a turn between scripts and throws
 * once the signal aborts.
 */
export async function listGlobalFunctions(scripts: ListedScript[], signal: AbortSignal): Promise<GlobalFunctions> {
    // starts with the functions of Lua itself as another value because a script that replaces one, like a test with its
    // own `require`, doesn't replace the function in each script
    const globals: GlobalFunctions = new Map(luaFunctions.map(name => [JSON.stringify(name), null]));
    const yieldTurn = createYielder(signal);

    for (const script of scripts) {
        await yieldTurn();

        const functionRows = listFunctionRows(script);
        for (const { globalKey, values } of readNames(script.text).paths) {
            if (globalKey !== null && values.length > 0) {
                const row = values.length === 1 && !globals.has(globalKey) ? functionRows.get(values[0]) : undefined;
                globals.set(globalKey, row ?? null);
            }
        }
    }

    return globals;
}
