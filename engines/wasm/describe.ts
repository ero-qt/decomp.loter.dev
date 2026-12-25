import { parseTarget } from '#contract/document';
import type { Description } from '#contract/engine';
import type { Type } from 'wasmparser/dist/esm/WasmParser.js';
import { formatType } from './details';
import type { OpenFile } from './handlers';
import type { ModuleEntry, Space, WasmModule } from './module';

/** The open modules by their file ids. */
export type OpenFiles = Map<number, OpenFile>;

/** A row of an open module with its file. */
export interface FoundRow {
    fileId: number;
    file: OpenFile;
    index: number;
}

// space -> the WAT keyword of an entry's definition
const keywords: Record<Space, string> = {
    type: 'type',
    function: 'func',
    table: 'table',
    memory: 'memory',
    global: 'global',
    tag: 'tag',
    element: 'elem',
    data: 'data',
};

/** Finds the row of a row target, or returns `undefined` for another target and a row that no open module has. */
export function findTargetRow(files: OpenFiles, target: string): FoundRow | undefined {
    let parsed: ReturnType<typeof parseTarget>;
    try {
        parsed = parseTarget(target);
    } catch {
        return undefined;
    }

    const file = 'fileId' in parsed ? files.get(parsed.fileId) : undefined;
    if (!file || !('fileId' in parsed) || file.rows[parsed.key] === undefined) {
        return undefined;
    }

    return { fileId: parsed.fileId, file, index: parsed.key };
}

function writeSignature(module: WasmModule, typeIndex: number | undefined): string {
    const signature = typeIndex === undefined ? undefined : module.entries.type[typeIndex]?.signature;
    if (!signature) {
        return typeIndex === undefined ? '' : ` (type $${module.entries.type[typeIndex]?.name ?? `type${typeIndex}`})`;
    }

    const typeName = (index: number) => module.entries.type[index]?.name ?? `type${index}`;
    const list = (keyword: string, types: Type[]) => {
        return types.length === 0 ? '' : ` (${keyword} ${types.map(type => formatType(type, typeName)).join(' ')})`;
    };

    return `${list('param', signature.params)}${list('result', signature.results)}`;
}

// writes the part of an entry's definition after its name, like ` (mut i32)` for a mutable global
function writeEntryType(module: WasmModule, entry: ModuleEntry): string {
    switch (entry.space) {
        case 'function':
            return writeSignature(module, entry.typeIndex);
        case 'type':
            return entry.signature ? ` (func${writeSignature(module, entry.index)})` : ` (${entry.detail})`;
        case 'global':
            return entry.detail.startsWith('mut ') ? ` (mut ${entry.detail.slice('mut '.length)})` : ` ${entry.detail}`;
        case 'table':
            return ` ${entry.detail}`;
        default:
            return '';
    }
}

/** Writes an entry's definition in WAT, like `(func $area (param i32 i32) (result i32))`, inside its import. */
export function writeDefinition(module: WasmModule, entry: ModuleEntry): string {
    const definition = `(${keywords[entry.space]} $${entry.name}${writeEntryType(module, entry)})`;
    if (entry.imported === undefined) {
        return definition;
    }

    const dot = entry.imported.indexOf('.');

    return `(import ${JSON.stringify(entry.imported.slice(0, dot))} ${JSON.stringify(entry.imported.slice(dot + 1))} ${definition})`;
}

function listFacts(entry: ModuleEntry): [string, string][] {
    const facts: [string, string][] = [['index', String(entry.index)]];
    if (entry.body) {
        facts.push(['offset', `0x${entry.body.start.toString(16)}`], ['size', `${entry.body.end - entry.body.start} bytes`]);
    }
    if (entry.exportNames.length > 0) {
        facts.push(['exports', entry.exportNames.join(', ')]);
    }

    return facts;
}

/**
 * Describes a row of an open module, an entry with its definition in WAT and its section as its container, or returns
 * `null` for another target.
 */
export function describeTarget(files: OpenFiles, target: string): Description | null {
    const found = findTargetRow(files, target);
    if (!found) {
        return null;
    }

    const { file, index } = found;
    const item = file.items[index];
    if ('title' in item) {
        return { text: item.title, container: null, facts: [], missingFile: null };
    }

    const parent = file.rows[file.rows[index].parent];

    return { text: writeDefinition(file.module, item), container: parent?.name ?? null, facts: listFacts(item), missingFile: null };
}
