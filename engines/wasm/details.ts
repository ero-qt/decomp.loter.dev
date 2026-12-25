import type { IGlobalType, IMemoryType, ITableType, ITypeEntry, Type } from 'wasmparser/dist/esm/WasmParser.js';
import { referenceKinds, typeForms, typeNames } from './codes';

/**
 * Writes the detail of an entry's type once every type has its name, because a type can point at a later type. Takes
 * a type's name by its index and a function type's text by the type's index.
 */
export type Detail = (typeName: (index: number) => string, functionType: (index: number) => string) => string;

/** Writes a value or reference type as WAT, like `i32` or `(ref null $shape)`. */
export function formatType(type: Type, typeName: (index: number) => string): string {
    const name = typeNames[type.kind];
    if (name !== undefined) {
        return name;
    }
    if (type.kind === referenceKinds.ref || type.kind === referenceKinds.refNull) {
        const heapIndex = (type as Type & { ref_index: number }).ref_index;
        const heap = heapIndex >= 0 ? `$${typeName(heapIndex)}` : (typeNames[heapIndex] ?? String(heapIndex)).replace(/ref$/, '');

        return type.kind === referenceKinds.refNull ? `(ref null ${heap})` : `(ref ${heap})`;
    }

    return type.isIndex ? `$${typeName(type.index)}` : String(type.kind);
}

/** Writes a count with the word, like `1 byte` or `9 bytes`. */
export function pluralize(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function formatLimits({ initial, maximum }: { initial: number; maximum?: number }): string {
    return maximum === undefined ? String(initial) : `${initial}..${maximum}`;
}

export function describeType({ form, params = [], returns = [] }: ITypeEntry): Detail {
    if (form === typeForms.struct) {
        return () => 'struct';
    }
    if (form === typeForms.array) {
        return () => 'array';
    }

    return typeName => {
        const list = (types: Type[]) => types.map(type => formatType(type, typeName)).join(', ');

        return returns.length === 0 ? `(${list(params)})` : `(${list(params)}) -> ${list(returns)}`;
    };
}

export function describeTable({ elementType, limits }: ITableType): Detail {
    return typeName => `${formatLimits(limits)} ${formatType(elementType, typeName)}`;
}

export function describeMemory({ limits }: IMemoryType): Detail {
    return () => `${formatLimits(limits)} page${limits.initial === 1 && limits.maximum === undefined ? '' : 's'}`;
}

export function describeGlobal({ contentType, mutability }: IGlobalType): Detail {
    return typeName => `${mutability ? 'mut ' : ''}${formatType(contentType, typeName)}`;
}
