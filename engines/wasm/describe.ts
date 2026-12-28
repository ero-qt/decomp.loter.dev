import type { Description } from '#contract/engine';
import type { Type } from 'wasmparser/dist/esm/WasmParser.js';
import type { FoundRow } from '../shared/engine';
import { formatType } from './details';
import type { OpenFile } from './handlers';
import type { ModuleEntry, WasmModule } from './module';
import { keywords } from './names';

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
            return ` ${entry.detail.replace('..', ' ')}`;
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

    return `(import ${JSON.stringify(entry.imported.module)} ${JSON.stringify(entry.imported.field)} ${definition})`;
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

/** Describes a section with its title, or an entry with its definition in WAT and its section as its container. */
export function describeRow({ file, row }: FoundRow<OpenFile>): Description {
    const item = file.items[row.key];
    if ('title' in item) {
        return { text: item.title, container: null, facts: [], missingFile: null };
    }

    const parent = file.rows[row.parent];

    return { text: writeDefinition(file.module, item), container: parent?.name ?? null, facts: listFacts(item), missingFile: null };
}
