import { nameCollator, type Row } from '#contract/rows';
import { accessibilityOf, type Kind, modifiersOf } from '#contract/symbols';
import type { SymbolKind } from 'vscode';

// kind -> the place of the kind's rows below a row
const places: Record<Kind, number> = {
    namespace: 0,
    class: 1,
    struct: 1,
    interface: 1,
    enum: 1,
    delegate: 1,
    enum_member: 2,
    field: 3,
    constructor: 4,
    property: 5,
    indexer: 5,
    event: 6,
    method: 7,
    operator: 7,
    parameter: 8,
    local: 8,
    type_parameter: 8,
    label: 8,
    opcode: 8,
    record: 1,
    annotation: 1,
    section: -2,
    reference: 0,
    resource: 0,
    function: 7,
    variable: 3,
    keyword: 8,
    folder: -1,
};

/**
 * The outline's symbol kind of each kind. A kind that the outline doesn't have gets the nearest symbol kind, like
 * `Class` for a delegate or a record.
 */
export const symbolKinds: Record<Kind, keyof typeof SymbolKind> = {
    namespace: 'Namespace',
    class: 'Class',
    struct: 'Struct',
    interface: 'Interface',
    enum: 'Enum',
    delegate: 'Class',
    method: 'Method',
    constructor: 'Constructor',
    operator: 'Operator',
    property: 'Property',
    indexer: 'Property',
    field: 'Field',
    enum_member: 'EnumMember',
    event: 'Event',
    parameter: 'Variable',
    local: 'Variable',
    type_parameter: 'TypeParameter',
    label: 'Key',
    opcode: 'Operator',
    record: 'Class',
    annotation: 'Interface',
    section: 'Package',
    reference: 'Module',
    resource: 'File',
    function: 'Function',
    variable: 'Variable',
    keyword: 'Key',
    folder: 'Package',
};

/**
 * Compares 2 rows below the same row for the Symbols view. Sections come before folders, folders before namespaces,
 * namespaces before types and types before members, members sort by kind and rows with the same place sort by name, but
 * enum members keep the engine's order.
 */
export function compareRows(first: Row, second: Row): number {
    return places[first.kind] - places[second.kind] || (first.kind === 'enum_member' ? 0 : nameCollator.compare(first.name, second.name));
}

/** Writes a row's tooltip, like `public static Largest (Shape, Shape)`. */
export function writeTooltip({ flags, name, detail }: Row): string {
    const isStatic = modifiersOf(flags).includes('static');

    return [accessibilityOf(flags), isStatic ? 'static' : '', name, detail].filter(Boolean).join(' ');
}
