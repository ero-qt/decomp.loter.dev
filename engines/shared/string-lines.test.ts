import { expect, test } from 'bun:test';
import { findStringLines } from './string-lines';

// finds the lines of the text that start inside 1 of the quoted parts
function findLines(text: string): number[] {
    return findStringLines(text, [...text.matchAll(/"[^"]*"/g)].map(({ 0: { length }, index }) => ({ start: index, end: index + length })));
}

test('findStringLines finds each line between the quotes, up to the line of the closing quote', () => {
    expect(findLines('first\n"a\nb\n\nc"\nlast\n')).toEqual([2, 3, 4]);
});

test('findStringLines finds the line after a string that starts or ends with a line end', () => {
    expect(findLines('"\na" "b\n"\n')).toEqual([1, 2]);
});

test('findStringLines leaves out a line that starts with a string or comes after 1', () => {
    expect(findLines('"a"\n"b"\n\n"c"\n')).toEqual([]);
});

test('findStringLines finds the lines of a string that ends with the text', () => {
    expect(findStringLines('x\n"a\nb\n', [{ start: 2, end: 7 }])).toEqual([2, 3]);
    expect(findStringLines('', [])).toEqual([]);
});
