import type { Row } from '#contract/rows';
import { flagsOf, type Kind } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { formatDocumentPath, nameDocument, parseDocumentPath } from './document-paths';

const parts = { engineId: 'fake', viewId: 'code', fileId: 1, key: 2 };

function createRow(kind: Kind, name: string, parent: number, detail = ''): Row {
    return { kind, flags: flagsOf('', 'document'), parent, key: 0, name, detail, hiddenViews: 0 };
}

test("formatDocumentPath writes the engine's id, the view's id, the row target, the document's name and the view's extension", () => {
    expect(formatDocumentPath(parts, 'Circle', '.code')).toBe('/fake/code/1:2/Circle.code');
});

test("formatDocumentPath doesn't add the view's extension to a name that ends with it", () => {
    expect(formatDocumentPath(parts, 'circle.code', '.code')).toBe('/fake/code/1:2/circle.code');
    expect(formatDocumentPath(parts, 'CIRCLE.CODE', '.code')).toBe('/fake/code/1:2/CIRCLE.CODE');
});

test('parseDocumentPath reads back the parts of a path with a negative key and an extension with 2 dots', () => {
    const negative = { ...parts, viewId: 'il', fileId: 12, key: -1 };

    expect(formatDocumentPath(negative, 'Shapes.Shape', '.il.txt')).toBe('/fake/il/12:ffffffff/Shapes.Shape.il.txt');
    expect(parseDocumentPath(formatDocumentPath(negative, 'Shapes.Shape', '.il.txt'))).toEqual(negative);
});

test("formatDocumentPath escapes a slash in the document's name, so the name stays the path's last segment", () => {
    const path = formatDocumentPath(parts, 'Outer/Inner', '.code');

    expect(path).toBe('/fake/code/1:2/Outer%2FInner.code');
    expect(parseDocumentPath(path)).toEqual(parts);
});

test("parseDocumentPath returns undefined for a path without a target and for a target that isn't a row target", () => {
    for (const path of ['/fake', '/fake/code/L:0/area.code', '/fake/code/x/area.code']) {
        expect(parseDocumentPath(path)).toBeUndefined();
    }
});

test("nameDocument adds the name of the row above and the detail for an engine that shows the row above", () => {
    const rows = [
        createRow('section', 'Rooms', -1),
        createRow('resource', 'room0', 0),
        createRow('event', 'Creation Code', 1),
        createRow('event', 'obj_player 100000', 1, 'Pre-Create'),
    ];

    expect(nameDocument(rows, rows[2], true)).toBe('room0 Creation Code');
    expect(nameDocument(rows, rows[3], true)).toBe('room0 obj_player 100000 Pre-Create');
});

test("nameDocument only writes the row's name for a row at the top, in a section or in a folder", () => {
    const rows = [
        createRow('section', 'Scripts', -1),
        createRow('function', 'scr_button', 0, '()'),
        createRow('class', 'Circle', -1, 'Shape'),
        createRow('folder', 'Scripts', -1),
        createRow('function', 'scr_text', 3, '()'),
    ];

    expect(nameDocument(rows, rows[1], true)).toBe('scr_button');
    expect(nameDocument(rows, rows[2], true)).toBe('Circle');
    expect(nameDocument(rows, rows[4], true)).toBe('scr_text');
});

test("nameDocument only writes an event's name for an engine that doesn't show the row above", () => {
    const rows = [createRow('class', 'Button', -1), createRow('event', 'Clicked', 0, 'EventHandler')];

    expect(nameDocument(rows, rows[1], false)).toBe('Clicked');
});
