import type { Row } from '#contract/rows';
import { accessibilityOf, type Kind, modifiersOf } from '#contract/symbols';
import type { SymbolKind } from 'vscode';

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

/** Writes a row's tooltip, like `public static Largest (Shape, Shape)`. */
export function writeTooltip({ flags, name, detail }: Row): string {
    const isStatic = modifiersOf(flags).includes('static');

    return [accessibilityOf(flags), isStatic ? 'static' : '', name, detail].filter(Boolean).join(' ');
}
