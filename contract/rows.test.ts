import { expect, test } from 'bun:test';
import {
    compareRows,
    defaultMemberOrder,
    findDocumentRow,
    findRowIndex,
    type MemberOrder,
    readRows,
    type Row,
    writeRows,
} from './rows';
import { flagsOf, type Kind } from './symbols';

const rows: Row[] = [
    { kind: 'namespace', flags: 0, parent: -1, key: 0, name: 'Shapes', detail: '', hiddenViews: 0 },
    { kind: 'enum', flags: flagsOf('public'), parent: 0, key: 0x02000002, name: 'Color', detail: '', hiddenViews: 0 },
    { kind: 'enum_member', flags: flagsOf('public', 'static', 'const'), parent: 1, key: 0x04000001, name: 'Red', detail: '= 0', hiddenViews: 0 },
];
const methodsFirst: MemberOrder['groups'] = ['methods', 'fields', 'constructors', 'properties', 'events', 'nested types'];

function createRow(kind: Kind, name: string): Row {
    return { ...rows[0], kind, name };
}

function sortNames(rows: Row[], order = defaultMemberOrder, aboveKind?: Kind): string[] {
    return rows.toSorted((first, second) => compareRows(first, second, order, aboveKind)).map(row => row.name);
}

test('rows come back the same from their written form', () => {
    expect(readRows(writeRows(rows))).toEqual(rows);
});

test('rows hidden in views come back the same from their written form', () => {
    const hidden = [rows[0], { ...rows[1], hiddenViews: 1 }, { ...rows[2], hiddenViews: 3 }];

    expect(readRows(writeRows(hidden))).toEqual(hidden);
});

test('readRows refuses a row that shows in a view that hides its parent', () => {
    const shown = writeRows([rows[0], { ...rows[1], hiddenViews: 2 }, { ...rows[2], hiddenViews: 1 }]);

    expect(() => readRows(shown)).toThrow('row 2 shows in a view that hides its parent');
});

test('readRows refuses a row whose parent is the row or a later row', () => {
    const own = writeRows([{ ...rows[0], parent: 0 }]);
    const later = writeRows([{ ...rows[0], parent: 1 }, rows[1]]);

    expect(() => readRows(own)).toThrow("row 0 has the parent 0, which isn't an earlier row");
    expect(() => readRows(later)).toThrow("row 0 has the parent 1, which isn't an earlier row");
});

test('readRows refuses an unknown kind', () => {
    const written = writeRows(rows);
    written.values[0] = 99;

    expect(() => readRows(written)).toThrow('row 0 has the unknown kind 99');
});

test('readRows refuses rows without a name and a detail for each row', () => {
    const names = writeRows(rows);
    const details = writeRows(rows);
    names.names.pop();
    details.details.pop();

    expect(() => readRows(names)).toThrow('3 rows have 2 names and 3 details');
    expect(() => readRows(details)).toThrow('3 rows have 3 names and 2 details');
});

test("readRows refuses a name or a detail that isn't a string", () => {
    const names = writeRows(rows);
    const details = writeRows(rows);
    names.names[1] = 3 as unknown as string;
    details.details[2] = null as unknown as string;

    expect(() => readRows(names)).toThrow("row 1 has a name or a detail that isn't a string");
    expect(() => readRows(details)).toThrow("row 2 has a name or a detail that isn't a string");
});

test('readRows refuses values that end inside a row', () => {
    const written = writeRows(rows);

    expect(() => readRows({ ...written, values: written.values.subarray(0, 12) })).toThrow("12 values aren't 5 for each row");
});

test('findDocumentRow finds the nearest row at or above a row with the `document` modifier', () => {
    const typeRows: Row[] = [
        rows[0],
        { ...rows[1], flags: flagsOf('public', 'document') },
        rows[2],
        { ...rows[2], parent: 2, key: 0x04000002, name: 'Green' },
    ];

    expect([0, 1, 2, 3].map(index => findDocumentRow(typeRows, index))).toEqual([undefined, 1, 1, 1]);
    expect(findDocumentRow(rows, 2)).toBeUndefined();
});

test("findRowIndex finds the index of the row with each key and -1 for a key that isn't a row's key", () => {
    const keyed = [5, 0, 2, 9].map(key => ({ ...rows[0], key }));

    expect([5, 0, 2, 9, 1, 4, -1].map(key => findRowIndex(keyed, key))).toEqual([0, 1, 2, 3, -1, -1, -1]);
});

test('compareRows puts namespaces before types and sorts both by name', () => {
    const rows = [
        createRow('class', 'Zeta'),
        createRow('namespace', 'Beta'),
        createRow('struct', 'Alpha'),
        createRow('namespace', 'Alpha.Inner'),
    ];

    expect(sortNames(rows)).toEqual(['Alpha.Inner', 'Beta', 'Alpha', 'Zeta']);
});

test('compareRows puts sections before namespaces and sorts them by name', () => {
    const rows = [
        createRow('namespace', 'Alpha'),
        createRow('section', 'Resources'),
        createRow('class', 'Zeta'),
        createRow('section', 'References'),
    ];

    expect(sortNames(rows)).toEqual(['References', 'Resources', 'Alpha', 'Zeta']);
});

test('compareRows puts folders after sections and before their files', () => {
    const rows = [
        createRow('resource', 'conf.lua'),
        createRow('folder', 'libs'),
        createRow('section', 'Resources'),
        createRow('folder', 'data'),
    ];

    expect(sortNames(rows)).toEqual(['Resources', 'data', 'libs', 'conf.lua']);
});

test('compareRows sorts the types of every kind together by name', () => {
    const rows = [
        createRow('annotation', 'G'),
        createRow('record', 'F'),
        createRow('delegate', 'E'),
        createRow('enum', 'D'),
        createRow('interface', 'C'),
        createRow('struct', 'B'),
        createRow('class', 'A'),
    ];

    expect(sortNames(rows)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
});

test('compareRows puts nested types before members and sorts members by kind, then by name', () => {
    const rows = [
        createRow('operator', 'op_Addition'),
        createRow('method', 'Scale'),
        createRow('method', 'Area'),
        createRow('constructor', 'Shape'),
        createRow('event', 'Changed'),
        createRow('indexer', 'this[]'),
        createRow('property', 'Name'),
        createRow('field', 'sides'),
        createRow('class', 'Part'),
    ];

    expect(sortNames(rows)).toEqual(['Part', 'sides', 'Shape', 'Name', 'this[]', 'Changed', 'Area', 'op_Addition', 'Scale']);
});

test("compareRows keeps enum members in the engine's order before the other members", () => {
    const rows = [
        createRow('method', 'ToText'),
        createRow('enum_member', 'Red'),
        createRow('enum_member', 'Green'),
        createRow('enum_member', 'Blue'),
    ];

    expect(sortNames(rows)).toEqual(['Red', 'Green', 'Blue', 'ToText']);
});

test("compareRows puts methods first for an order that starts with methods and keeps the file's order for 'file'", () => {
    const members = [
        createRow('class', 'Part'),
        createRow('class', 'Edge'),
        createRow('field', 'sides'),
        createRow('field', 'color'),
        createRow('operator', 'op_Addition'),
        createRow('method', 'Scale'),
        createRow('method', 'Area'),
    ];

    expect(sortNames(members, { groups: methodsFirst, sort: 'name' }, 'class')).toEqual([
        'Area',
        'op_Addition',
        'Scale',
        'color',
        'sides',
        'Edge',
        'Part',
    ]);
    expect(sortNames(members, { groups: methodsFirst, sort: 'file' }, 'class')).toEqual([
        'op_Addition',
        'Scale',
        'Area',
        'sides',
        'color',
        'Part',
        'Edge',
    ]);
});

test('compareRows keeps enum members before the members of every order', () => {
    const members = [
        createRow('method', 'ToText'),
        createRow('class', 'Part'),
        createRow('enum_member', 'Red'),
        createRow('enum_member', 'Green'),
    ];

    expect(sortNames(members, defaultMemberOrder, 'enum')).toEqual(['Part', 'Red', 'Green', 'ToText']);
    expect(sortNames(members, { groups: methodsFirst, sort: 'name' }, 'enum')).toEqual(['Red', 'Green', 'ToText', 'Part']);
});

test("compareRows sorts rows outside a type by name for 'file', except functions, which keep the file's order after the types", () => {
    const items = [
        createRow('function', 'start'),
        createRow('function', 'finish'),
        createRow('class', 'Zeta'),
        createRow('struct', 'Alpha'),
        createRow('resource', 'main.lua'),
        createRow('reference', 'conf.lua'),
        createRow('namespace', 'Drawing'),
        createRow('folder', 'libs'),
        createRow('folder', 'data'),
        createRow('section', 'Resources'),
        createRow('section', 'References'),
    ];
    const order: MemberOrder = { groups: methodsFirst, sort: 'file' };

    for (const aboveKind of ['namespace', undefined] as const) {
        expect(sortNames(items, order, aboveKind)).toEqual([
            'References',
            'Resources',
            'data',
            'libs',
            'conf.lua',
            'Drawing',
            'main.lua',
            'Alpha',
            'Zeta',
            'start',
            'finish',
        ]);
    }
});
