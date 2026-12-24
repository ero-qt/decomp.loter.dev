import { expect, test } from 'bun:test';
import { writeNotShown } from './notes';

test('writeNotShown writes the counts above 0 with their words for 1 and for more', () => {
    expect(writeNotShown([1, 'class', 'classes'], [0, 'module', 'modules'], [2, 'nested JAR', 'nested JARs'])).toBe(
        '1 class and 2 nested JARs not shown',
    );
});

test('writeNotShown writes an empty text without a count above 0', () => {
    expect(writeNotShown([0, 'class', 'classes'])).toBe('');
});
