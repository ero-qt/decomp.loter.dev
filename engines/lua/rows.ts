import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import type { UnluacProtoMeta } from 'unluac-js';
import { type Declaration, findDeclarations } from './document';
import type { Resource, Script } from './files';

/** A script with its row, which the rows of the script's functions follow in the order of the text. */
export interface ListedScript extends Omit<Script, 'functions'> {
    /** The index of the script's row. */
    firstRow: number;
    /** The function of each row after the script's row. */
    rowFunctions: UnluacProtoMeta[];
    /** The declaration of each row from the script's row on. */
    declarations: Declaration[];
}

/** The rows of an open file with the file's scripts in the order of their rows. */
export interface LuaRows {
    rows: Row[];
    scripts: ListedScript[];
}

const numberFormat = new Intl.NumberFormat('en');

/** Finds the script of a script's or a function's row, or returns `undefined` for the rows before the scripts. */
export function findRowScript({ scripts }: LuaRows, index: number): ListedScript | undefined {
    return scripts.findLast(({ firstRow }) => firstRow <= index);
}

/**
 * Lists the section `Resources` with a row for each resource when the file has resources, then a flat row for each
 * folder with its whole path, then a row for each script, which has its own document, with a row for each of the
 * script's functions with a name after it. A function is below the nearest function around it that has a name, else
 * below the script.
 */
export function listRows(scripts: Script[], resources: Resource[]): LuaRows {
    const rows: Row[] = [];

    function add(row: Pick<Row, 'kind' | 'flags' | 'name' | 'parent'>, detail = ''): number {
        return rows.push({ ...row, key: rows.length, detail, hiddenViews: 0 }) - 1;
    }

    // adds the rows of the functions inside a function, with the function of each row in `rowFunctions`
    function addInnerFunctions(functions: UnluacProtoMeta[], { children }: UnluacProtoMeta, parent: number, rowFunctions: UnluacProtoMeta[]) {
        // sorts the functions by their lines because LuaJIT stores the functions backwards. A function that the text
        // leaves out doesn't have a line or a name
        const inner = children
            .map(id => functions[id])
            .sort((first, second) => (first.generatedLineStart ?? 0) - (second.generatedLineStart ?? 0));

        for (const child of inner) {
            let innerParent = parent;
            if (child.name) {
                innerParent = add({ kind: 'function', flags: 0, name: child.name, parent });
                rowFunctions.push(child);
            }

            addInnerFunctions(functions, child, innerParent, rowFunctions);
        }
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

    const listed = scripts.map(({ functions, ...script }) => {
        const parent = folderRows.get(script.folder) ?? -1;
        const firstRow = add({ kind: 'resource', flags: flagsOf('', 'document'), name: script.name, parent });
        const rowFunctions: UnluacProtoMeta[] = [];
        if (functions.length > 0) {
            addInnerFunctions(functions, functions[0], firstRow, rowFunctions);
        }

        return { ...script, firstRow, rowFunctions, declarations: findDeclarations(script.text, rowFunctions) };
    });

    return { rows, scripts: listed };
}
