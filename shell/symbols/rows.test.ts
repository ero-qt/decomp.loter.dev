import type { Row } from '#contract/rows';
import { type Accessibility, flagsOf, type Kind, type Modifier } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { writeTooltip } from './rows';

function createRow(kind: Kind, name: string, detail = '', accessibility: Accessibility = 'public', ...modifiers: Modifier[]): Row {
    return { kind, flags: flagsOf(accessibility, ...modifiers), parent: -1, key: 0, name, detail, hiddenViews: 0 };
}

test("writeTooltip writes a row's accessibility, static mark, name and detail", () => {
    const largest = createRow('method', 'Largest', '(Shape, Shape)', 'public', 'static', 'extern');

    expect(writeTooltip(largest)).toBe('public static Largest (Shape, Shape)');
    expect(writeTooltip(createRow('field', 'sides', '', 'private protected', 'readonly'))).toBe('private protected sides');
    expect(writeTooltip(createRow('enum_member', 'Red', '= 0'))).toBe('public Red = 0');
});

test('writeTooltip writes only the name of a row without an accessibility, a static mark or a detail', () => {
    expect(writeTooltip(createRow('namespace', 'Drawing', '', ''))).toBe('Drawing');
});
