// copies the numbers of wasmparser's `const enum`s that the engine reads, because `isolatedModules` doesn't let code
// read a `const enum` from a package's types

/** The states of wasmparser's `BinaryReader` after a read. */
export const readerStates = {
    error: -1,
    endWasm: 2,
    beginSection: 3,
    endSection: 4,
    typeEntry: 11,
    importEntry: 12,
    functionEntry: 13,
    tableEntry: 14,
    memoryEntry: 15,
    exportEntry: 17,
    nameEntry: 19,
    tagEntry: 23,
    beginFunctionBody: 28,
    codeOperator: 30,
    endFunctionBody: 31,
    beginElementEntry: 33,
    beginDataEntry: 36,
    dataEntryBody: 37,
    endDataEntry: 38,
    beginGlobalEntry: 39,
} as const;

/** The ids of a module's sections. */
export const sectionIds = {
    custom: 0,
    type: 1,
    import: 2,
    function: 3,
    table: 4,
    memory: 5,
    global: 6,
    export: 7,
    start: 8,
    element: 9,
    code: 10,
    data: 11,
    tag: 13,
} as const;

/** The kinds of an import or an export, in the order of their numbers. */
export const externalKinds = ['function', 'table', 'memory', 'global', 'tag'] as const;

/** The subsections of the name section that the engine reads, by their numbers. */
export const nameTypes = {
    function: 1,
    local: 2,
    type: 4,
    table: 5,
    memory: 6,
    global: 7,
    tag: 11,
} as const;

/** The forms of a type entry. */
export const typeForms = {
    func: -32,
    struct: -33,
    array: -34,
} as const;

/** The value and reference types by their numbers. */
export const typeNames: Record<number, string> = {
    [-1]: 'i32',
    [-2]: 'i64',
    [-3]: 'f32',
    [-4]: 'f64',
    [-5]: 'v128',
    [-8]: 'i8',
    [-9]: 'i16',
    [-12]: 'nullexnref',
    [-13]: 'nullfuncref',
    [-14]: 'nullexternref',
    [-15]: 'nullref',
    [-16]: 'funcref',
    [-17]: 'externref',
    [-18]: 'anyref',
    [-19]: 'eqref',
    [-20]: 'i31ref',
    [-21]: 'structref',
    [-22]: 'arrayref',
    [-23]: 'exnref',
};

/** The numbers of a reference type with a heap type, like `(ref $shape)`. */
export const referenceKinds = {
    ref: -28,
    refNull: -29,
} as const;
