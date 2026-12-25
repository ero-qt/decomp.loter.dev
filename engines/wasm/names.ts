import type { ModuleEntry, Space, WasmModule } from './module';

// the characters of a WAT name after its `$`
const nameCharacter = /[0-9A-Za-z!#$%&'*+\-./:<=>?@\\^_`|~]/;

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

    for (const space of Object.keys(entries) as Space[]) {
        for (const entry of entries[space]) {
            const field = entry.imported?.slice(entry.imported.indexOf('.') + 1);
            const wanted = sectionNames.get(space)?.get(entry.index) ?? entry.exportNames[0] ?? field ?? '';
            entry.name = takeName(cleanName(wanted) || `${prefixes[space]}${entry.index}`, taken);
        }
    }

    return taken;
}
