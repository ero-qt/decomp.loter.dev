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

/** Returns the name or the name with the first free number after it, and takes it. */
export function takeName(name: string, taken: Set<string>): string {
    let free = name;
    for (let number = 1; taken.has(free); number++) {
        free = `${name}_${number}`;
    }

    taken.add(free);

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
            entry.name = takeName(cleanName(wanted) || `${prefixes[space]}${entry.index}`, taken);
        }
    }

    return taken;
}

/**
 * Returns the names that the disassembler writes, which are the entries' names and names of locals and labels that
 * don't take an entry's name. A local without a name in the name section is `var<index>`, like wasmparser's.
 */
export function createNameResolver({ entries, localNames, takenNames }: WasmModule): INameResolver {
    // function index -> local index -> the local's unique name
    const locals = new Map<number, Map<number, string>>();
    // label index -> the label's unique name
    const labels = new Map<number, string>();
    const labelNames = new Set(takenNames);

    function nameOf(space: Space, index: number): string {
        return `$${entries[space][index]?.name ?? `${prefixes[space]}${index}`}`;
    }

    function nameLocal(funcIndex: number, index: number): string {
        const named = locals.get(funcIndex) ?? new Map<number, string>();
        locals.set(funcIndex, named);
        if (!named.has(index)) {
            const wanted = cleanName(localNames.get(funcIndex)?.get(index) ?? '') || `var${index}`;
            const used = new Set(named.values());
            let free = wanted;
            for (let number = 1; takenNames.has(free) || used.has(free); number++) {
                free = `${wanted}_${number}`;
            }

            named.set(index, free);
        }

        return `$${named.get(index)}`;
    }

    function nameLabel(index: number): string {
        if (!labels.has(index)) {
            labels.set(index, takeName(`label${index}`, labelNames));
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
        getFunctionName: index => nameOf('function', index),
        getVariableName: nameLocal,
        getFieldName: (_, index) => `$field${index}`,
        getLabel: nameLabel,
    };
}
