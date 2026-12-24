import type { Row } from '#contract/rows';
import { flagsOf } from '#contract/symbols';
import type { UnluacProtoMeta } from 'unluac-js';

/** The rows of an open file with the function of each row. */
export interface LuaRows {
    rows: Row[];
    /** Row index -> the row's function, which is the main function for the script's row. */
    rowFunctions: UnluacProtoMeta[];
}

/**
 * Returns the source file's path from the debug name of a script's main function, or an empty text without one. Only
 * reads a name that starts with `@` as a path because Lua puts `=` before any other label and uses the text of a script
 * from a string as the script's name.
 */
export function findSourcePath(debugName: string | null): string {
    return debugName?.startsWith('@') ? debugName.slice(1) : '';
}

// returns the source file's name, or the bytecode file's name with `.lua` in place of `.luac`
function findScriptName(fileName: string, debugName: string | null): string {
    return findSourcePath(debugName).split(/[/\\]/).at(-1) || fileName.replace(/\.luac$/i, '.lua');
}

/**
 * Lists a row for the script, then a row for each function with a name in the order of the decompiled text. A function
 * is below the nearest function around it that has a name, else below the script, which has its own document. The
 * functions are in the order of their ids, which starts with the script's main function.
 */
export function listRows(fileName: string, functions: UnluacProtoMeta[]): LuaRows {
    const [main] = functions;
    const rows: Row[] = [];
    const rowFunctions: UnluacProtoMeta[] = [];

    function add(rowFunction: UnluacProtoMeta, row: Pick<Row, 'kind' | 'flags' | 'name' | 'parent'>): number {
        rowFunctions.push(rowFunction);

        return rows.push({ ...row, key: rows.length, detail: '', hiddenViews: 0 }) - 1;
    }

    function addInnerFunctions({ children }: UnluacProtoMeta, parent: number) {
        // sorts the functions by their lines because LuaJIT stores the functions backwards. A function that the text
        // leaves out doesn't have a line or a name
        const inner = children
            .map(id => functions[id])
            .sort((first, second) => (first.generatedLineStart ?? 0) - (second.generatedLineStart ?? 0));

        for (const child of inner) {
            addInnerFunctions(child, child.name ? add(child, { kind: 'function', flags: 0, name: child.name, parent }) : parent);
        }
    }

    const script = add(main, { kind: 'resource', flags: flagsOf('', 'document'), name: findScriptName(fileName, main.name), parent: -1 });
    addInnerFunctions(main, script);

    return { rows, rowFunctions };
}
