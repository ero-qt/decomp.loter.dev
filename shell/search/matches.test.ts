import { expect, test } from 'bun:test';
import { scoreMatches, sortMatches } from './matches';

function pickTexts(texts: string[], query: string): string[] {
    return sortMatches(scoreMatches(texts.map(text => ({ text })), query)).map(({ item }) => item.text);
}

test('scoreMatches finds `GetArea` for `GtAr` and leaves out the texts without the letters in order', () => {
    expect(pickTexts(['GetArea', 'Shape', 'Gather'], 'GtAr')).toEqual(['GetArea']);
});

test('sortMatches puts a text equal to the query first, then a text that starts with the query, then a text with the query inside', () => {
    expect(pickTexts(['GetArea', 'AreaOf', 'Area'], 'Area')).toEqual(['Area', 'AreaOf', 'GetArea']);
});

test('sortMatches keeps the order of texts with the same score', () => {
    expect(pickTexts(['Class3', 'Class1', 'Class2'], 'Class')).toEqual(['Class3', 'Class1', 'Class2']);
});
