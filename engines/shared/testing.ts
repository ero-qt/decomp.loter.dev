import { type Document, formatTarget, readTokens } from '#contract/document';
import type { Engine } from '#contract/engine';
import { restoreWorker, useInThreadWorker } from '#contract/in-thread-worker';
import type { Setting } from '#contract/manifest';
import { connectEngine, type ConnectOptions } from '#contract/queue';
import { compareRows, defaultMemberOrder, type Row } from '#contract/rows';
import type { EngineHandlers } from '#contract/serve';
import { modifiersOf } from '#contract/symbols';
import { afterEach, beforeEach } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export { buildStamped, type StampedBuild } from './stamp';

/**
 * Serves an engine's handlers in an in-thread worker during each test of a file and returns the function that connects
 * a test.
 */
export function useEngine(create: () => EngineHandlers, options: ConnectOptions, readMemoryBytes?: () => number): () => Engine {
    beforeEach(() => useInThreadWorker(create, readMemoryBytes));
    afterEach(restoreWorker);

    return () => connectEngine('engine.js', options);
}

/** Lists the defaults of an engine's settings with the other value for the changed on/off settings. */
export function changeSettings<Name extends string>(
    properties: Record<Name, { default: Setting['default'] }>,
    ...changed: Name[]
): Record<string, Setting['default']> {
    const names = Object.keys(properties) as Name[];

    return Object.fromEntries(names.map(name => {
        const value = properties[name].default;

        return [name, typeof value === 'boolean' ? value !== changed.includes(name) : value];
    }));
}

/** Finds a tool by each of `names` in turn, in the folder of the environment variable, else on the PATH. */
export function findTool(names: string[], envName?: string): string | undefined {
    const folder = envName === undefined ? undefined : process.env[envName];
    const inFolder = folder ? names.map(name => join(folder, name)).find(path => existsSync(path)) : undefined;

    return inFolder ?? names.map(name => Bun.which(name)).find(path => path !== null) ?? undefined;
}

/** Finds the tool like `findTool`, or throws a text with what to install and why the tests need it. */
export function requireTool(names: string[], what: string, why: string, envName?: string): string {
    const found = findTool(names, envName);
    if (!found) {
        throw new Error(`Install ${what} because the tests ${why}.`);
    }

    return found;
}

/** The members of a type in the order of a document and in the order of the Symbols view. */
export interface TypeMembers {
    type: string;
    /** The names in the order of their declarations in the document. */
    declared: string[];
    /** The names in the order of the Symbols view. */
    shown: string[];
}

/** Lists the members of each type that the documents of `documentRows` declare, with `order` for the Symbols view. */
export async function listMemberOrders(
    rows: Row[],
    fileId: number,
    documentRows: Row[],
    read: (key: number) => Promise<Document>,
    order = defaultMemberOrder,
): Promise<TypeMembers[]> {
    const orders: TypeMembers[] = [];
    for (const documentRow of documentRows) {
        const declarations = new Map<string, number>();
        for (const { target, flags, start } of readTokens(await read(documentRow.key))) {
            if (target !== null && modifiersOf(flags).includes('declaration') && !declarations.has(target)) {
                declarations.set(target, start);
            }
        }

        const starts = new Map<Row, number>();
        for (const row of rows) {
            const start = declarations.get(formatTarget({ fileId, key: row.key }));
            if (start === undefined || row === documentRow) {
                continue;
            }

            // takes the property for its accessors because the C# has 2 methods for a property that C# can't declare
            const parent = rows[row.parent];
            const member = parent.kind === 'property' || parent.kind === 'indexer' ? parent : row;
            starts.set(member, Math.min(start, starts.get(member) ?? start));
        }

        for (const [parent, members] of Map.groupBy(starts.keys(), member => member.parent)) {
            const { name, kind } = rows[parent];
            orders.push({
                type: name,
                declared: members.toSorted((first, second) => starts.get(first)! - starts.get(second)!).map(member => member.name),
                shown: members.toSorted((first, second) => compareRows(first, second, order, kind)).map(member => member.name),
            });
        }
    }

    return orders;
}
