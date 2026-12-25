import { expect, test } from 'bun:test';
import { tokenize } from './gml';

// reads each token as its type and its text, and checks that the text is at the token's place
function readTokens(text: string, hasEscapes = true): string[] {
    return tokenize(text, hasEscapes).map(token => {
        expect(text.slice(token.start, token.start + token.text.length)).toBe(token.text);

        return `${token.type} ${token.text}`;
    });
}

test('tokenize reads names, keywords, numbers and operators', () => {
    expect(readTokens('if (hp <= 0x1F) global.score_2 += .5;')).toEqual([
        'keyword if',
        'symbol (',
        'identifier hp',
        'symbol <=',
        'number 0x1F',
        'symbol )',
        'identifier global',
        'symbol .',
        'identifier score_2',
        'symbol +=',
        'number .5',
        'symbol ;',
    ]);
});

test('tokenize reads each form of a number', () => {
    const numbers = ['0', '1.25', '1_000', '$FF', '0x7f', '0b1010', '#FF8000', '#FF8000AA'];

    expect(readTokens(numbers.join(' '))).toEqual(numbers.map(number => `number ${number}`));
});

test("tokenize reads an accessor's opening bracket and a name of the compiler as 1 token each", () => {
    expect(readTokens('list[| 0] grid[# 1] raw[@ 2] @@This@@')).toEqual([
        'identifier list',
        'symbol [|',
        'number 0',
        'symbol ]',
        'identifier grid',
        'symbol [#',
        'number 1',
        'symbol ]',
        'identifier raw',
        'symbol [@',
        'number 2',
        'symbol ]',
        'identifier @@This@@',
    ]);
});

test('tokenize ends a line comment at the line end and a block comment at its end', () => {
    expect(readTokens('a // function b(\nb /* "c\n*/ d')).toEqual([
        'identifier a',
        'comment // function b(',
        'identifier b',
        'comment /* "c\n*/',
        'identifier d',
    ]);
});

test('tokenize reads strings with escapes and verbatim strings of GameMaker 2', () => {
    const strings = [String.raw`"say \"function fake(\" \\"`, '@"C:\\"', `@'2\nlines "'`];

    expect(readTokens(strings.join(' '))).toEqual(strings.map(string => `string ${string}`));
});

test('tokenize reads strings of GameMaker: Studio 1 without escapes, over lines and with both quotes', () => {
    const strings = ['"C:\\"', `'say "hi"'`, `"2\nlines 'function fake('"`];

    expect(readTokens(strings.join(' '), false)).toEqual(strings.map(string => `string ${string}`));
});

test('tokenize reads the code in the fields of a template string', () => {
    expect(readTokens(String.raw`$"\{ {f({ a: $"{b}" })}{c} \"" + d`)).toEqual([
        String.raw`string $"\{ `,
        'symbol {',
        'identifier f',
        'symbol (',
        'symbol {',
        'identifier a',
        'symbol :',
        'string $"',
        'symbol {',
        'identifier b',
        'symbol }',
        'string "',
        'symbol }',
        'symbol )',
        'symbol }',
        'symbol {',
        'identifier c',
        'symbol }',
        String.raw`string  \""`,
        'symbol +',
        'identifier d',
    ]);
});

test('tokenize reads a template string at the start of an array', () => {
    expect(readTokens('[$"{f("a")}", b] list[$ "c"]')).toEqual([
        'symbol [',
        'string $"',
        'symbol {',
        'identifier f',
        'symbol (',
        'string "a"',
        'symbol )',
        'symbol }',
        'string "',
        'symbol ,',
        'identifier b',
        'symbol ]',
        'identifier list',
        'symbol [$',
        'string "c"',
        'symbol ]',
    ]);
});

test('tokenize reads the rest of a text with an unclosed string, comment or field', () => {
    expect(readTokens('a "b')).toEqual(['identifier a', 'string "b']);
    expect(readTokens('a "b\\')).toEqual(['identifier a', 'string "b\\']);
    expect(readTokens("a 'b", false)).toEqual(['identifier a', "string 'b"]);
    expect(readTokens('a /* b')).toEqual(['identifier a', 'comment /* b']);
    expect(readTokens('$"a{b')).toEqual(['string $"a', 'symbol {', 'identifier b']);
    expect(readTokens('} ) é')).toEqual(['symbol }', 'symbol )', 'symbol é']);
});

test('tokenize leaves out only the spaces of any mix of signs', () => {
    const parts = ['"', "'", '$"', '@"', '{', '}', '\\', '/*', '*/', '//', '\n', ' ', 'a', '9', '$', '#', '@', '.', '\ufeff', '\ud83d', '\0', '✓'];
    // counts up instead of random numbers because each run then reads the same texts
    const texts = Array.from({ length: 20000 }, (_, seed) => {
        return Array.from({ length: 12 }, (_, index) => parts[(Math.imul(seed * 12 + index + 1, 2654435761) >>> 16) % parts.length]).join('');
    });

    for (const text of texts) {
        for (const hasEscapes of [true, false]) {
            let end = 0;
            for (const token of tokenize(text, hasEscapes)) {
                expect(text.slice(end, token.start).trim()).toBe('');
                expect(text.startsWith(token.text, token.start)).toBe(true);
                end = token.start + token.text.length;
            }

            expect(text.slice(end).trim()).toBe('');
        }
    }
});

test('tokenize reads a comment of 10 MB as 1 token', () => {
    const comment = `/*${'* "{'.repeat(2.5 * 1024 ** 2)}*/`;

    expect(tokenize(`${comment}hp`, true).map(({ start }) => start)).toEqual([0, comment.length]);
});

test('tokenize reads damaged texts of 1 MB in a few seconds', () => {
    const start = performance.now();

    for (const part of ['@', '"', '$"{', '/*', '\\', '{', '#', '$', '.', '"\\', '$f', '0x', '*/', '}', '$"{{}']) {
        const tokens = tokenize(part.repeat(1024 ** 2 / part.length), true);

        expect(tokens.length).toBeGreaterThan(0);
    }

    expect(performance.now() - start).toBeLessThan(5000);
});
