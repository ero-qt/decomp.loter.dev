import type { INameResolver } from 'wasmparser/dist/esm/WasmDis.js';
import type { Space, WasmModule } from './module';

// the characters of a WAT name after its `$`
const nameCharacter = /[0-9A-Za-z!#$%&'*+\-./:<=>?@\\^_`|~]/;

/** Space -> the WAT keyword of an entry's definition, which also starts the name of an entry without a name. */
export const keywords: Record<Space, string> = {
    type: 'type',
    function: 'func',
    table: 'table',
    memory: 'memory',
    global: 'global',
    tag: 'tag',
    element: 'elem',
    data: 'data',
};

/** Replaces the characters that a WAT name can't have with `_`. */
export function cleanName(name: string): string {
    return Array.from(name, character => (nameCharacter.test(character) ? character : '_')).join('');
}

// returns the function that finds a name that isn't taken, the name or the name with the first free number after it
function createNameFinder(isTaken: (name: string) => boolean): (name: string) => string {
    // name -> the next number to try, because a module can give thousands of entries the same name
    const numbers = new Map<string, number>();

    return name => {
        let free = name;
        let number = numbers.get(name) ?? 1;
        for (; isTaken(free); number++) {
            free = `${name}_${number}`;
        }
        numbers.set(name, number);

        return free;
    };
}

/**
 * Gives each entry a unique name, which is the name section's name, else its first export's name, else an import's
 * field, else its space and index like `func12`. Makes names unique across spaces, so a name finds 1 entry.
 */
export function nameEntries({ entries, sectionNames }: WasmModule): Set<string> {
    const taken = new Set<string>();
    const findFreeName = createNameFinder(name => taken.has(name));
    for (const space of Object.keys(entries) as Space[]) {
        for (const entry of entries[space]) {
            const wanted = sectionNames.get(space)?.get(entry.index) ?? entry.exportNames[0] ?? entry.imported?.field ?? '';
            entry.name = findFreeName(cleanName(wanted) || `${keywords[space]}${entry.index}`);
            taken.add(entry.name);
        }
    }

    return taken;
}

/**
 * Returns the names that the disassembler writes, which are the entries' names and names of locals and labels that
 * don't take an entry's name. A local without a name in the name section is `var<index>`, like wasmparser's. An excerpt
 * of a module leaves out the module's first `skippedFunctions` functions, which the disassembler doesn't count.
 */
export function createNameResolver({ entries, localNames, takenNames }: WasmModule, skippedFunctions = 0): INameResolver {
    // function index -> the unique names of the function's locals and the function that finds them
    const locals = new Map<number, { names: Map<number, string>; used: Set<string>; findFreeName(name: string): string }>();
    // label index -> the label's unique name
    const labels = new Map<number, string>();

    function nameOf(space: Space, index: number): string {
        return `$${entries[space][index]?.name ?? `${keywords[space]}${index}`}`;
    }

    function nameLocal(funcIndex: number, index: number): string {
        let named = locals.get(funcIndex);
        if (!named) {
            const used = new Set<string>();
            named = { names: new Map(), used, findFreeName: createNameFinder(name => takenNames.has(name) || used.has(name)) };
            locals.set(funcIndex, named);
        }

        const { names, used, findFreeName } = named;
        if (!names.has(index)) {
            const free = findFreeName(cleanName(localNames.get(funcIndex)?.get(index) ?? '') || `var${index}`);
            names.set(index, free);
            used.add(free);
        }

        return `$${names.get(index)}`;
    }

    const findFreeLabel = createNameFinder(name => takenNames.has(name) || [...locals.values()].some(({ used }) => used.has(name)));

    function nameLabel(index: number): string {
        if (!labels.has(index)) {
            labels.set(index, findFreeLabel(`label${index}`));
        }

        return `$${labels.get(index)}`;
    }

    return {
        getTypeName: index => nameOf('type', index),
        getTableName: index => nameOf('table', index),
        getMemoryName: index => nameOf('memory', index),
        getGlobalName: index => nameOf('global', index),
        getElementName: index => nameOf('element', index),
        getTagName: index => nameOf('tag', index),
        getFunctionName: (index, isImport, isRef) => nameOf('function', isImport || isRef ? index : index + skippedFunctions),
        getVariableName: (funcIndex, index) => nameLocal(funcIndex + skippedFunctions, index),
        getFieldName: (_, index) => `$field${index}`,
        getLabel: nameLabel,
    };
}
