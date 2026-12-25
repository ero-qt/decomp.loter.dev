import type { Row } from '#contract/rows';
import { flagsOf, type Kind } from '#contract/symbols';
import { sectionIds } from './codes';
import type { ByteRange, ModuleEntry, ModuleSection, Space, WasmModule } from './module';

/** The rows of an open module, with the section or entry of each row at the row's index, which is also its key. */
export interface WasmRows {
    rows: Row[];
    items: (ModuleSection | ModuleEntry)[];
    /** Entry -> the index of the entry's row. */
    entryRows: Map<ModuleEntry, number>;
    /** Entry's name without its `$` -> the entry, which the unique names allow. */
    nameEntries: Map<string, ModuleEntry>;
}

// section id -> the space of the entries that the module defines below the section's row and the kind of their rows
const sectionSpaces: Record<number, [Space, Kind]> = {
    [sectionIds.type]: ['type', 'struct'],
    [sectionIds.function]: ['function', 'function'],
    [sectionIds.table]: ['table', 'resource'],
    [sectionIds.memory]: ['memory', 'resource'],
    [sectionIds.tag]: ['tag', 'event'],
    [sectionIds.global]: ['global', 'variable'],
    [sectionIds.element]: ['element', 'resource'],
    [sectionIds.data]: ['data', 'resource'],
};

const documentFlags = flagsOf('', 'document');

/** The most bytes of a data segment that a document shows, because a segment can have megabytes. */
export const maxDataBytes = 4096;

/**
 * Returns the offsets of the WAT lines of a section or a function. A section's line is at the start or at the end of
 * its entry, like a global's line after the global's value, so a section's lines are after its start up to its end.
 */
export function findLineRange(item: ModuleSection | ModuleEntry): ByteRange {
    return 'title' in item ? { start: item.start + 1, end: item.end + 1 } : item.range!;
}

/** Writes the note of a module's row, which counts the data segments that the documents cut. */
export function writeNote({ entries }: WasmModule): string {
    const cut = entries.data.filter(segment => (segment.data?.length ?? 0) > maxDataBytes).length;
    if (cut === 0) {
        return '';
    }

    return `Cuts ${cut} data segment${cut === 1 ? '' : 's'} after ${maxDataBytes.toLocaleString('en-US')} bytes.`;
}

/**
 * Lists a row with its own document for each section in the module's order, and below it the section's imports or the
 * entries that the module defines. A function has its own document too.
 */
export function listRows({ sections, entries, imports }: WasmModule): WasmRows {
    const rows: Row[] = [];
    const items: (ModuleSection | ModuleEntry)[] = [];
    const entryRows = new Map<ModuleEntry, number>();
    const nameEntries = new Map<string, ModuleEntry>();

    function add(item: ModuleSection | ModuleEntry, row: Omit<Row, 'key' | 'hiddenViews'>): number {
        items.push(item);
        if ('space' in item) {
            entryRows.set(item, rows.length);
            nameEntries.set(item.name, item);
        }

        return rows.push({ ...row, key: rows.length, hiddenViews: 0 }) - 1;
    }

    for (const section of sections) {
        const parent = add(section, { kind: 'section', flags: documentFlags, parent: -1, name: section.title, detail: '' });
        if (section.id === sectionIds.import) {
            for (const entry of imports) {
                add(entry, { kind: 'reference', flags: 0, parent, name: entry.name, detail: `${entry.imported} ${entry.detail}`.trimEnd() });
            }
        }

        const [space, kind] = sectionSpaces[section.id] ?? [];
        for (const entry of space === undefined ? [] : entries[space].filter(found => found.imported === undefined)) {
            const flags = space === 'function' ? documentFlags : 0;
            add(entry, { kind: kind!, flags, parent, name: entry.name, detail: entry.detail });
        }
    }

    return { rows, items, entryRows, nameEntries };
}
