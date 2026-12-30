import { expect, test } from 'bun:test';

interface Rule {
    name?: string;
    match?: string;
    begin?: string;
    end?: string;
    patterns?: { include: string }[];
    captures?: Record<string, { name: string }>;
    beginCaptures?: Record<string, { name: string }>;
}

const grammar: { scopeName: string; patterns: { include: string }[]; repository: Record<string, Rule> } = await Bun.file(
    new URL('../grammars/gml.tmLanguage.json', import.meta.url),
).json();

// returns each text that a rule of the grammar colors in a line, with the text's scope
function colorText(ruleName: string, line: string): [text: string, scope: string][] {
    const { name, match, begin, captures = {}, beginCaptures = captures } = grammar.repository[ruleName];
    const found = new RegExp(match ?? begin!).exec(line);
    if (!found) {
        return [];
    }

    const captured = Object.entries(beginCaptures).map(([index, { name }]): [string, string] => [found[Number(index)], name]);

    return captured.length > 0 ? captured.filter(([text]) => text !== undefined) : [[found[0], name!]];
}

// returns the text that a rule with a start and an end covers, from the start of the text
function readRange(ruleName: string, text: string): string | undefined {
    const { begin, end } = grammar.repository[ruleName];
    const start = new RegExp(`^(?:${begin})`).exec(text)?.[0].length;
    const found = start === undefined ? undefined : new RegExp(end!).exec(text.slice(start));

    return found ? text.slice(0, start! + found.index + found[0].length) : undefined;
}

test('GML grammar colors comments over a line and between their signs', () => {
    expect(grammar.scopeName).toBe('source.gml');
    expect(colorText('comment-line', 'hp = 5; // the "health"')).toEqual([['// the "health"', 'comment.line.double-slash.gml']]);
    expect(colorText('comment-block', '/* a')).toEqual([['/*', 'comment.block.gml']]);
    expect(readRange('comment-block', '/* a\nb */ c')).toBe('/* a\nb */');
});

test('GML grammar ends each form of a string at its closing quote, also after line ends', () => {
    expect(readRange('string-double', '"a\nb" + "c"')).toBe('"a\nb"');
    expect(readRange('string-single', `'say "hi"' + 'c'`)).toBe(`'say "hi"'`);
    expect(readRange('string-verbatim-double', '@"C:\\" + "c"')).toBe('@"C:\\"');
    expect(readRange('string-verbatim-single', `@'C:\\' + "c"`)).toBe(`@'C:\\'`);
    expect(readRange('string-template', '$"score" + "c"')).toBe('$"score"');
});

test('GML grammar ends a string of GameMaker: Studio 1 at the first quote, also after a backslash', () => {
    const strings = ['"\\";', '"\\" + name + "\\" + file;', '"C:\\", "D:\\", "E:\\");', '"\\" + \'"\' + "b";', '"two'];
    const stringEnds = strings.map(text => readRange('string-without-escapes', text));

    expect(stringEnds).toEqual(['"\\"', '"\\"', '"C:\\"', '"\\"', undefined]);
});

test('GML grammar reads the escapes of a line whose strings all end in the line', () => {
    for (const text of ['"\\"" + "b";', '"\\\\";', '"a", "\\"b\\"", "\\\\");', '"a" + $"b {c} \\"" + "";', '"";']) {
        expect(readRange('string-without-escapes', text)).toBeUndefined();
    }

    const rules = grammar.patterns.map(({ include }) => include);

    expect(rules.indexOf('#string-without-escapes')).toBeLessThan(rules.indexOf('#string-double'));
});

test("GML grammar reads the escapes of a string in a template string's field, whose line has a quote after the field", () => {
    for (const ruleName of ['template-field', 'braces']) {
        const rules = grammar.repository[ruleName].patterns!.map(({ include }) => include);

        expect(rules.indexOf('#string-double')).toBeGreaterThan(-1);
        expect(rules.indexOf('#string-double')).toBeLessThan(rules.indexOf('$self'));
    }
});

test('GML grammar colors an escape in a string and the braces around a field of a template string', () => {
    for (const escape of ['\\"', '\\n', '\\x41', '\\u00e9', '\\101']) {
        expect(colorText('escape', `a${escape}!`)).toEqual([[escape, 'constant.character.escape.gml']]);
    }
    expect(colorText('template-field', 'score {score}')).toEqual([['{', 'punctuation.definition.template-expression.begin.gml']]);
    expect(readRange('template-field', '{score}!')).toBe('{score}');
});

test('GML grammar colors each form of a number and leaves out a digit in a name', () => {
    for (const number of ['0', '1.25', '.5', '1_000', '$FF', '0x7f', '0b1010', '#FF8000', '#FF8000AA']) {
        expect([number, colorText('number', `(${number})`)[0]?.[0]]).toEqual([number, number]);
    }
    expect(colorText('number', 'argument0')).toEqual([]);
});

test('GML grammar colors keywords, but not a name that starts with one', () => {
    expect(colorText('keyword', 'if (hp)')).toEqual([['if', 'keyword.control.gml']]);
    expect(colorText('keyword-operator', 'a div b')).toEqual([['div', 'keyword.operator.word.gml']]);
    expect(colorText('storage-type', 'var steps')).toEqual([['var', 'storage.type.gml']]);
    expect(colorText('storage-modifier', 'static area')).toEqual([['static', 'storage.modifier.gml']]);
    expect(colorText('keyword', 'if_hit = 1')).toEqual([]);
});

test('GML grammar colors the values and the instances that the language names', () => {
    for (const value of ['true', 'false', 'undefined', 'noone', 'all']) {
        expect(colorText('constant-language', `a = ${value};`)).toEqual([[value, 'constant.language.gml']]);
    }
    for (const instance of ['self', 'other', 'global']) {
        expect(colorText('variable-language', `${instance}.hp`)).toEqual([[instance, 'variable.language.gml']]);
    }
});

test('GML grammar colors names in upper case and names with the prefix of a built-in constant as constants', () => {
    for (const name of ['MAX_HP', 'vk_space', 'c_white', 'ev_create']) {
        expect(colorText('constant', `(${name})`)).toEqual([[name, 'variable.other.constant.gml']]);
    }
    expect(colorText('constant', 'Shape(spec_white)')).toEqual([]);
});

test("GML grammar colors a function's declaration, a parameter and a call", () => {
    expect(colorText('function', 'function Shape(arg0) constructor')).toEqual([
        ['function', 'storage.type.function.gml'],
        ['Shape', 'entity.name.function.gml'],
    ]);
    expect(colorText('function', 'on_death = function()')).toEqual([['function', 'storage.type.function.gml']]);
    expect(colorText('function-name', 'on_death = function()')).toEqual([['on_death', 'entity.name.function.gml']]);
    expect(colorText('function-name', 'draw: function()')).toEqual([['draw', 'entity.name.function.gml']]);
    expect(colorText('function-name', 'draw = other')).toEqual([]);
    expect(colorText('parameter', '(arg0 = 5)')).toEqual([['arg0', 'variable.parameter.gml']]);
    expect(colorText('call', 'draw_text(8, 8, hp)')).toEqual([['draw_text', 'entity.name.function.gml']]);
});

test('GML grammar colors macros and regions', () => {
    expect(colorText('macro', '#macro SPEED 4')).toEqual([
        ['#macro', 'keyword.control.directive.gml'],
        ['SPEED', 'variable.other.constant.gml'],
    ]);
    expect(colorText('region', '    #region the "menu"')).toEqual([
        ['#region', 'keyword.control.directive.gml'],
        [' the "menu"', 'comment.line.gml'],
    ]);
    expect(colorText('region', '#endregion')[0]).toEqual(['#endregion', 'keyword.control.directive.gml']);
});

test('GML grammar colors operators', () => {
    expect(colorText('operator', 'hp -= 1')).toEqual([['-=', 'keyword.operator.gml']]);
});
