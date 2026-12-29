import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import type { Declaration } from './document';
import type { Resource, Script } from './files';

/** A script with its row, which the rows of the script's functions follow in the order of the text. */
export interface ListedScript extends Script {
    /** The index of the script's row. */
    firstRow: number;
    /** The declaration of each row from the script's row on. */
    declarations: Declaration[];
}

/** The rows of an open file with the file's scripts in the order of their rows. */
export interface LuaRows {
    rows: Row[];
    scripts: ListedScript[];
}

const numberFormat = new Intl.NumberFormat('en');

/** Finds the script of a script's or a function's row by its key, or returns `undefined` for a row before the scripts. */
export function findRowScript({ rows, scripts }: LuaRows, key: number): ListedScript | undefined {
    return scripts.findLast(({ firstRow }) => rows[firstRow].key <= key);
}

/** Lists the functions of a script by the end of their parameters, each with the index of its row. */
export function listFunctionRows({ firstRow, declarations }: ListedScript): Map<number, number> {
    const rows = declarations.map(({ nameLength, parametersEnd }, index) => ({ nameLength, parametersEnd, row: firstRow + index }));

    return new Map(rows.filter(({ nameLength }) => nameLength > 0).map(({ parametersEnd, row }) => [parametersEnd, row]));
}

/**
 * Lists the section `Resources` with a row for each resource when the file has resources, then a flat row for each
 * folder with its whole path, then a row for each script, which has its own document, with a row for each of the
 * script's functions with a name after it, or with `not decompiled` for a script without its code unless the script
 * still waits for the decompiler. A function is below the nearest function around it that has a name, else below the
 * script.
 *
 * The keys of a script and its functions don't change when another script gets functions, because each script takes as
 * many keys as its file has bytes.
 */
export function listRows(scripts: Script[], resources: Resource[]): LuaRows {
    const rows: Row[] = [];

    function add(row: Pick<Row, 'kind' | 'flags' | 'name' | 'parent'>, detail = '', key = rows.length): number {
        return rows.push({ ...row, key, detail, hiddenViews: 0 }) - 1;
    }

    if (resources.length > 0) {
        const parent = add({ kind: 'section', flags: 0, name: 'Resources', parent: -1 });
        for (const { name, size } of resources) {
            add({ kind: 'resource', flags: 0, name, parent }, `${numberFormat.format(size)} bytes`);
        }
    }

    const folders = [...new Set(scripts.map(script => script.folder))].filter(folder => folder !== '').sort();
    // folder's path -> the index of the folder's row
    const folderRows = new Map(folders.map(name => [name, add({ kind: 'folder', flags: 0, name, parent: -1 })]));

    let scriptKey = rows.length;

    const listed = scripts.map(script => {
        const parent = folderRows.get(script.folder) ?? -1;
        const detail = script.missingReason === null || script.isWaiting ? '' : 'not decompiled';
        const firstRow = add({ kind: 'resource', flags: flagsOf('', 'document'), name: script.name, parent }, detail, scriptKey);
        for (const [index, { name, parent: outer }] of script.functions.entries()) {
            // puts a function with the parent -1 below the script's row
            add({ kind: 'function', flags: 0, name, parent: firstRow + 1 + outer }, '', scriptKey + 1 + index);
        }

        // leaves enough keys for the script's functions because each takes at least 1 byte of the script
        scriptKey += 1 + script.size;

        const declaration = { start: 0, nameStart: 0, nameLength: 0, parametersEnd: 0, end: script.text.length };

        return { ...script, firstRow, declarations: [declaration, ...script.functions] };
    });

    return { rows, scripts: listed };
}
