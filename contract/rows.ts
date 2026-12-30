import { hasModifier, type Kind, kinds } from './symbols';

/** A symbol in the tree of a file, like a namespace, a type or a member. */
export interface Row {
    kind: Kind;
    flags: number;
    /** The index of the row that contains this row, or -1 for a row at the top. */
    parent: number;
    /** The symbol's number, which the engine picks and which is unique in the symbol's file. */
    key: number;
    name: string;
    /** The text after the name, like the value of an enum member. */
    detail: string;
    /**
     * The views whose documents don't declare the row, as the bit at each view's index in the manifest, like 1 for a
     * backing field that only the second view declares.
     */
    hiddenViews: number;
}

/** The rows of a file as an engine sends them, with 5 values for each row: kind, flags, parent, key and hiddenViews. */
export interface Rows {
    values: Int32Array;
    names: string[];
    details: string[];
}

const valuesPerRow = 5;

// compares names without case and numbers by value because a file manager sorts files that way
export const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The groups of a type's members in their default order. */
export const memberGroups = ['nested types', 'fields', 'constructors', 'properties', 'events', 'methods'] as const;

type MemberGroup = (typeof memberGroups)[number];

/** The order of a type's members. */
export interface MemberOrder {
    /** Each group once, starting with the group whose rows come first. */
    groups: readonly MemberGroup[];
    /** The order of the members in each group, by name or like the engine's rows. */
    sort: 'name' | 'file';
}

export const defaultMemberOrder: MemberOrder = { groups: memberGroups, sort: 'name' };

export function writeRows(rows: Row[]): Rows {
    const values = new Int32Array(rows.length * valuesPerRow);
    rows.forEach(({ kind, flags, parent, key, hiddenViews }, index) => {
        values.set([kinds.indexOf(kind), flags, parent, key, hiddenViews], index * valuesPerRow);
    });

    return { values, names: rows.map(row => row.name), details: rows.map(row => row.detail) };
}

/**
 * Reads the rows that an engine sent and throws for rows that break the layout, like a parent that isn't an earlier row
 * or a row that shows in a view that hides its parent.
 */
export function readRows({ values, names, details }: Rows): Row[] {
    if (values.length % valuesPerRow !== 0) {
        throw new Error(`${values.length} values aren't ${valuesPerRow} for each row`);
    }

    const count = values.length / valuesPerRow;
    if (names.length !== count || details.length !== count) {
        throw new Error(`${count} rows have ${names.length} names and ${details.length} details`);
    }

    const rows: Row[] = [];
    for (const [index, name] of names.entries()) {
        const [kindNumber, flags, parent, key, hiddenViews] = values.subarray(index * valuesPerRow, (index + 1) * valuesPerRow);
        const kind = kinds[kindNumber];
        if (kind === undefined) {
            throw new Error(`row ${index} has the unknown kind ${kindNumber}`);
        }
        if (parent < -1 || parent >= index) {
            throw new Error(`row ${index} has the parent ${parent}, which isn't an earlier row`);
        }
        if (typeof name !== 'string' || typeof details[index] !== 'string') {
            throw new Error(`row ${index} has a name or a detail that isn't a string`);
        }
        if (parent >= 0 && (rows[parent].hiddenViews & ~hiddenViews) !== 0) {
            throw new Error(`row ${index} shows in a view that hides its parent`);
        }

        rows.push({ kind, flags, parent, key, name, detail: details[index], hiddenViews });
    }

    return rows;
}

/**
 * Finds the row whose document shows a row, which is the nearest row at or above the row with the `document` modifier.
 * Returns the found row's index, or `undefined` when no row at or above the row has the modifier.
 */
export function findDocumentRow(rows: Row[], index: number): number | undefined {
    for (let current = index; current >= 0; current = rows[current].parent) {
        if (hasModifier(rows[current].flags, 'document')) {
            return current;
        }
    }

    return undefined;
}

// listing's rows -> the row index of each key
const rowIndexes = new WeakMap<Row[], Map<number, number>>();

/**
 * Finds the index of the row with the key, or -1 when no row has the key. Keeps a map of the keys for rows whose keys
 * aren't their indexes because a reference search finds a row for each of hundreds of users.
 */
export function findRowIndex(rows: Row[], key: number): number {
    if (rows[key]?.key === key) {
        return key;
    }

    let indexes = rowIndexes.get(rows);
    if (!indexes) {
        indexes = new Map();
        for (const [index, row] of rows.entries()) {
            indexes.set(row.key, index);
        }
        rowIndexes.set(rows, indexes);
    }

    return indexes.get(key) ?? -1;
}

// kind -> the kind's group, or the place of the kind's rows before the groups (below 0) or after them
const places: Record<Kind, MemberGroup | number> = {
    namespace: -3,
    class: 'nested types',
    struct: 'nested types',
    interface: 'nested types',
    enum: 'nested types',
    delegate: 'nested types',
    method: 'methods',
    constructor: 'constructors',
    operator: 'methods',
    property: 'properties',
    indexer: 'properties',
    field: 'fields',
    enum_member: -1,
    event: 'events',
    parameter: memberGroups.length,
    local: memberGroups.length,
    type_parameter: memberGroups.length,
    label: memberGroups.length,
    opcode: memberGroups.length,
    record: 'nested types',
    annotation: 'nested types',
    section: -5,
    reference: -3,
    resource: -3,
    function: 'methods',
    variable: 'fields',
    keyword: memberGroups.length,
    folder: -4,
};

function findPlace(kind: Kind, { groups }: MemberOrder, aboveKind: Kind | undefined): number {
    // puts enum members between the nested types and the next group when the nested types come first
    if (kind === 'enum_member' && groups[0] === 'nested types') {
        return 0.5;
    }

    const place = places[kind];
    if (typeof place === 'number') {
        return place;
    }

    const isTypeOutsideType = place === 'nested types' && (aboveKind === undefined || places[aboveKind] !== 'nested types');

    return isTypeOutsideType ? -2 : groups.indexOf(place);
}

/**
 * Compares 2 rows below the same row, whose kind is `aboveKind`, for the Symbols view and the documents that follow the
 * member order. Sections come before folders, folders before namespaces, namespaces before types and types before
 * members. A type's members sort by group and rows with the same place sort by name, or keep the engine's order in a
 * group for the sort `file`. Enum members always keep the engine's order.
 */
export function compareRows(first: Pick<Row, 'kind' | 'name'>, second: Pick<Row, 'kind' | 'name'>, order: MemberOrder, aboveKind?: Kind): number {
    const place = findPlace(first.kind, order, aboveKind);
    const isInFileOrder = first.kind === 'enum_member' || (order.sort === 'file' && order.groups[place] !== undefined);

    return place - findPlace(second.kind, order, aboveKind) || (isInFileOrder ? 0 : nameCollator.compare(first.name, second.name));
}
