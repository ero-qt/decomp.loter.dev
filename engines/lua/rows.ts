import type { Row } from '#contract/rows';
import type { UnluacProtoMeta } from 'unluac-js';

// returns the source file's name, or the bytecode file's name with `.lua` in place of `.luac`. Only reads a debug name
// that starts with `@` as a path because Lua puts `=` before any other label and uses the text of a script from a
// string as the script's name
function findScriptName(fileName: string, debugName: string | null): string {
    const path = debugName?.startsWith('@') ? debugName.slice(1) : '';

    return path.split(/[/\\]/).at(-1) || fileName.replace(/\.luac$/i, '.lua');
}

/**
 * Lists a row for the script, then a row for each function with a name in the order of the decompiled text. A function
 * is below the nearest function around it that has a name, else below the script. The functions are in the order of
 * their ids, which starts with the script's main function.
 */
export function listRows(fileName: string, functions: UnluacProtoMeta[]): Row[] {
    const [main] = functions;
    const rows: Row[] = [];

    function add(kind: Row['kind'], name: string, parent: number): number {
        return rows.push({ kind, flags: 0, parent, key: rows.length, name, detail: '', hiddenViews: 0 }) - 1;
    }

    function addInnerFunctions({ children }: UnluacProtoMeta, parent: number) {
        // sorts the functions by their lines because LuaJIT stores the functions backwards. A function that the text
        // leaves out doesn't have a line or a name
        const inner = children
            .map(id => functions[id])
            .sort((first, second) => (first.generatedLineStart ?? 0) - (second.generatedLineStart ?? 0));

        for (const child of inner) {
            addInnerFunctions(child, child.name ? add('function', child.name, parent) : parent);
        }
    }

    addInnerFunctions(main, add('resource', findScriptName(fileName, main.name), -1));

    return rows;
}
