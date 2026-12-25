import {
    BinaryReader,
    bytesToString,
    type IDataSegmentBody,
    type IExportEntry,
    type IFunctionEntry,
    type IFunctionNameEntry,
    type IGlobalType,
    type IGlobalVariable,
    type IImportEntry,
    type ILocalNameEntry,
    type IMemoryType,
    type INameEntry,
    type ISectionInformation,
    type ITableType,
    type ITypeEntry,
    type Type,
} from 'wasmparser/dist/esm/WasmParser.js';
import { externalKinds, nameTypes, readerStates, sectionIds, typeForms } from './codes';
import { describeGlobal, describeMemory, describeTable, describeType, type Detail, pluralize } from './details';
import { nameEntries } from './names';

/** The index spaces of a module whose entries have names, like the module's functions. */
export type Space = 'type' | 'function' | 'table' | 'memory' | 'global' | 'tag' | 'element' | 'data';

/** A part of a module from its start to its end in bytes, like a section or a function's body. */
export interface ByteRange {
    start: number;
    end: number;
}

/** An entry of an index space, like the function with the index 3. */
export interface ModuleEntry {
    space: Space;
    index: number;
    /** The module and field of an import, like `env.log`, or `undefined` for an entry that the module defines. */
    imported?: string;
    exportNames: string[];
    /** The entry's type as text, like `(i32, i32) -> i32` for a function or `mut i32` for a global. */
    detail: string;
    /** The entry's unique name without its `$`, which `nameEntries` gives it. */
    name: string;
    /** The offsets of the entry's WAT lines, like a function's lines from its header to its end. */
    range?: ByteRange;
    /** The bytes of a function's body, from its size to its `end`. */
    body?: ByteRange;
    /** The index of a function's type. */
    typeIndex?: number;
    /** The bytes of a data segment. */
    data?: Uint8Array;
    /** The parameters and results of a function type. */
    signature?: { params: Type[]; results: Type[] };
}

/**
 * A section of a module with the range of its WAT lines' offsets, where the Functions section has the range of the
 * code section.
 */
export interface ModuleSection extends ByteRange {
    id: number;
    title: string;
}

/** A module's sections and the entries of its index spaces, with the names of its name section. */
export interface WasmModule {
    sections: ModuleSection[];
    entries: Record<Space, ModuleEntry[]>;
    /** The imported entries in the order of the import section. */
    imports: ModuleEntry[];
    /** Index space -> index -> the name in the module's name section. */
    sectionNames: Map<Space, Map<number, string>>;
    /** Function index -> local index -> the name in the module's name section. */
    localNames: Map<number, Map<number, string>>;
    /** The entries' names, which the names of locals and labels don't take. */
    takenNames: Set<string>;
}

const sectionTitles: Record<number, string> = {
    [sectionIds.type]: 'Types',
    [sectionIds.import]: 'Imports',
    [sectionIds.function]: 'Functions',
    [sectionIds.table]: 'Tables',
    [sectionIds.memory]: 'Memories',
    [sectionIds.tag]: 'Tags',
    [sectionIds.global]: 'Globals',
    [sectionIds.export]: 'Exports',
    [sectionIds.start]: 'Start',
    [sectionIds.element]: 'Elements',
    [sectionIds.data]: 'Data',
};

// the subsections of the name section with a list of an index space's entries, which all have the layout of the
// functions' list
const nameSpaces: Record<number, Space> = {
    [nameTypes.function]: 'function',
    [nameTypes.type]: 'type',
    [nameTypes.table]: 'table',
    [nameTypes.memory]: 'memory',
    [nameTypes.global]: 'global',
    [nameTypes.tag]: 'tag',
};

// the version word of a module, which a component replaces with its own version and layer
const moduleVersion = '01000000';

/** Creates a reader over all of a module's bytes. */
export function createReader(bytes: Uint8Array<ArrayBuffer>): BinaryReader {
    const reader = new BinaryReader();
    reader.setData(bytes.buffer, bytes.byteOffset, bytes.byteOffset + bytes.length);

    return reader;
}

// returns the offset after the LEB128 number at the offset
function skipLeb(bytes: Uint8Array, offset: number): number {
    let end = offset;
    while (end < bytes.length && (bytes[end] & 0x80) !== 0) {
        end++;
    }

    return end + 1;
}

/** Checks whether a file with the module's magic has another version word, like a component. */
export function hasOtherVersion(bytes: Uint8Array): boolean {
    return Array.from(bytes.subarray(4, 8), byte => byte.toString(16).padStart(2, '0')).join('') !== moduleVersion;
}

/** Reads a module's sections and entries with their names, but skips the functions' code until a document needs it. */
export function readModule(bytes: Uint8Array<ArrayBuffer>): WasmModule {
    const reader = createReader(bytes);
    const sections: ModuleSection[] = [];
    const entries: Record<Space, ModuleEntry[]> = {
        type: [],
        function: [],
        table: [],
        memory: [],
        global: [],
        tag: [],
        element: [],
        data: [],
    };
    const details = new Map<ModuleEntry, Detail>();
    const sectionNames = new Map<Space, Map<number, string>>();
    const localNames = new Map<number, Map<number, string>>();
    const imports: ModuleEntry[] = [];
    const definedFunctions: ModuleEntry[] = [];
    let current: ModuleSection | undefined;
    let codeIndex = 0;
    let codeCountEnd = 0;
    let start = 0;

    function add(space: Space, detail: Detail, more: Partial<ModuleEntry> = {}): ModuleEntry {
        const entry: ModuleEntry = { space, index: entries[space].length, exportNames: [], detail: '', name: '', ...more };
        entries[space].push(entry);
        details.set(entry, detail);

        return entry;
    }

    function readImport({ module, field, kind, funcTypeIndex, type }: IImportEntry) {
        const imported = `${bytesToString(module)}.${bytesToString(field)}`;
        const space = externalKinds[kind];
        if (space === 'function') {
            imports.push(add(space, (_, functionType) => functionType(funcTypeIndex!), { imported, typeIndex: funcTypeIndex }));
        } else if (space === 'table') {
            imports.push(add(space, describeTable(type as ITableType), { imported }));
        } else if (space === 'memory') {
            imports.push(add(space, describeMemory(type as IMemoryType), { imported }));
        } else if (space === 'global') {
            imports.push(add(space, describeGlobal(type as IGlobalType), { imported }));
        } else {
            imports.push(add('tag', () => '', { imported }));
        }
    }

    function readNames(entry: INameEntry) {
        const space = nameSpaces[entry.type];
        if (space !== undefined) {
            const names = new Map<number, string>();
            for (const { index, name } of (entry as IFunctionNameEntry).names) {
                names.set(index, bytesToString(name));
            }

            sectionNames.set(space, names);
        } else if (entry.type === nameTypes.local) {
            for (const { index, locals } of (entry as ILocalNameEntry).funcs) {
                localNames.set(index, new Map(locals.map(local => [local.index, bytesToString(local.name)])));
            }
        }
    }

    for (;;) {
        start = reader.position;
        if (!reader.read()) {
            throw new Error(reader.error?.message ?? 'The module ends before its last section.');
        }

        const { state, result } = reader as { state: number; result: unknown };
        if (state === readerStates.error) {
            throw reader.error;
        }
        if (state === readerStates.endWasm) {
            break;
        }

        switch (state) {
            case readerStates.beginSection: {
                const { id, name } = result as ISectionInformation;
                const isNameSection = id === sectionIds.custom && bytesToString(name) === 'name';
                codeCountEnd = id === sectionIds.code ? skipLeb(bytes, reader.position) : codeCountEnd;
                current = sectionTitles[id] === undefined ? undefined : { id, title: sectionTitles[id], start, end: start };
                if (current) {
                    sections.push(current);
                } else if (id !== sectionIds.code && !isNameSection) {
                    reader.skipSection();
                }
                break;
            }
            case readerStates.endSection:
                if (current) {
                    current.end = reader.position;
                }
                break;
            case readerStates.typeEntry: {
                const type = result as ITypeEntry;
                const signature = type.form === typeForms.func ? { params: type.params ?? [], results: type.returns ?? [] } : undefined;
                add('type', describeType(type), { signature });
                break;
            }
            case readerStates.importEntry:
                readImport(result as IImportEntry);
                break;
            case readerStates.functionEntry: {
                const { typeIndex } = result as IFunctionEntry;
                definedFunctions.push(add('function', (_, functionType) => functionType(typeIndex), { typeIndex }));
                break;
            }
            case readerStates.tableEntry:
                add('table', describeTable(result as ITableType));
                break;
            case readerStates.memoryEntry:
                add('memory', describeMemory(result as IMemoryType));
                break;
            case readerStates.beginGlobalEntry:
                add('global', describeGlobal((result as IGlobalVariable).type));
                break;
            case readerStates.tagEntry:
                add('tag', () => '');
                break;
            case readerStates.exportEntry: {
                const { field, kind, index } = result as IExportEntry;
                entries[externalKinds[kind]][index]?.exportNames.push(bytesToString(field));
                break;
            }
            case readerStates.beginElementEntry:
                add('element', () => '', { range: { start, end: start } });
                break;
            case readerStates.beginDataEntry:
                add('data', () => '', { range: { start, end: start } });
                break;
            case readerStates.dataEntryBody: {
                const segment = entries.data.at(-1)!;
                segment.data = (result as IDataSegmentBody).data;
                details.set(segment, () => pluralize(segment.data!.length, 'byte'));
                break;
            }
            case readerStates.endDataEntry:
                entries.data.at(-1)!.range!.end = reader.position;
                break;
            case readerStates.beginFunctionBody: {
                const defined = definedFunctions[codeIndex++];
                if (defined) {
                    defined.range = { start, end: start };
                    defined.body = { start: Math.max(start, codeCountEnd), end: start };
                }
                reader.skipFunctionBody();
                break;
            }
            case readerStates.endFunctionBody: {
                const defined = definedFunctions[codeIndex - 1];
                if (defined?.range && defined.body) {
                    defined.range.end = reader.position;
                    defined.body.end = reader.position;
                }
                break;
            }
            case readerStates.nameEntry:
                readNames(result as INameEntry);
                break;
        }
    }

    return finishModule({ sections, entries, imports, sectionNames, localNames, takenNames: new Set() }, details);
}

// gives the Functions section the range of the code section, whose bodies have the functions' lines, and writes the
// details once every type has its name
function finishModule(module: WasmModule, details: Map<ModuleEntry, Detail>): WasmModule {
    const { sections, entries } = module;
    module.takenNames = nameEntries(module);

    // moves the ranges of the element and data sections 1 byte later, because the disassembler gives a segment's line
    // the offset where the segment ends
    for (const section of sections.filter(found => found.id === sectionIds.element || found.id === sectionIds.data)) {
        section.start++;
        section.end++;
    }

    const bodies = entries.function.flatMap(entry => (entry.range ? [entry.range] : []));
    const functions = sections.find(section => section.id === sectionIds.function);
    if (functions && bodies.length > 0) {
        functions.start = bodies[0].start;
        functions.end = bodies.at(-1)!.end;
    }

    const typeName = (index: number) => entries.type[index]?.name ?? `type${index}`;
    const functionType = (index: number): string => {
        const type = entries.type[index];

        return type ? details.get(type)!(typeName, functionType) : `$type${index}`;
    };
    for (const [entry, detail] of details) {
        entry.detail = detail(typeName, functionType);
    }

    return module;
}
