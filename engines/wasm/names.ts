import type { INameResolver } from 'wasmparser/dist/esm/WasmDis.js';
import type { Space, WasmModule } from './module';

// the characters of a WAT name after its `$`
const nameCharacter = /[0-9A-Za-z!#$%&'*+\-./:<=>?@\\^_`|~]/;

// space -> the start of the name of an entry without a name, before its index
const prefixes: Record<Space, string> = {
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

// returns the name or the name with the first free number after it
function findFreeName(name: string, isTaken: (name: string) => boolean): string {
    let free = name;
    for (let number = 1; isTaken(free); number++) {
        free = `${name}_${number}`;
    }

    return free;
}

/**
 * Gives each entry a unique name, which is the name section's name, else its first export's name, else an import's
 * field, else its space and index like `func12`. Makes names unique across spaces, so a name finds 1 entry.
 */
export function nameEntries({ entries, sectionNames }: WasmModule): Set<string> {
    const taken = new Set<string>();
    for (const space of Object.keys(entries) as Space[]) {
        for (const entry of entries[space]) {
            const field = entry.imported?.slice(entry.imported.indexOf('.') + 1);
            const wanted = sectionNames.get(space)?.get(entry.index) ?? entry.exportNames[0] ?? field ?? '';
            entry.name = findFreeName(cleanName(wanted) || `${prefixes[space]}${entry.index}`, name => taken.has(name));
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
    // function index -> the unique names of the function's locals, by local index and as a set
    const locals = new Map<number, { names: Map<number, string>; used: Set<string> }>();
    // label index -> the label's unique name
    const labels = new Map<number, string>();

    function nameOf(space: Space, index: number): string {
        return `$${entries[space][index]?.name ?? `${prefixes[space]}${index}`}`;
    }

    function nameLocal(funcIndex: number, index: number): string {
        const named = locals.get(funcIndex) ?? { names: new Map<number, string>(), used: new Set<string>() };
        locals.set(funcIndex, named);
        const { names, used } = named;
        if (!names.has(index)) {
            const wanted = cleanName(localNames.get(funcIndex)?.get(index) ?? '') || `var${index}`;
            const free = findFreeName(wanted, name => takenNames.has(name) || used.has(name));
            names.set(index, free);
            used.add(free);
        }

        return `$${names.get(index)}`;
    }

    function nameLabel(index: number): string {
        if (!labels.has(index)) {
            labels.set(index, findFreeName(`label${index}`, name => takenNames.has(name)));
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
