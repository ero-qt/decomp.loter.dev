import { readTokens } from '#contract/document';
import { flagsOf, modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { type Annotation, type CodeRows, writeCode, writePrototype } from './code';

// a word of the C to annotate in order: the word, its highlight and the annotation that gives its name or address
type Mark = [word: string, highlight: string, detail?: Omit<Annotation, 'start' | 'end'>];

const rows: CodeRows = {
    fileId: 3,
    address: 0x1a30n,
    findRow: address => (address === 0x1a30n ? { key: 0x1a30, kind: 'method' } : address === 0x1a20n ? { key: 0x1a20, kind: 'method' } : undefined),
};

// annotates each word at its next place after the last word, with UTF-8 offsets like rz-ghidra
function annotate(code: string, marks: Mark[]): Annotation[] {
    const annotations: Annotation[] = [];
    let from = 0;
    for (const [word, highlight, detail] of marks) {
        const index = code.indexOf(word, from);
        const start = Buffer.byteLength(code.slice(0, index));
        const end = start + Buffer.byteLength(word);
        annotations.push({ start, end, type: 'syntax_highlight', syntax_highlight: highlight });
        if (detail) {
            annotations.push({ start, end, ...detail });
        }

        from = index + word.length;
    }

    return annotations;
}

function describeTokens(code: string, annotations: Annotation[]): string[] {
    const document = writeCode(code, annotations, rows);

    return readTokens(document).map(({ start, length, kind, flags, target }) => {
        return [document.text.slice(start, start + length), kind, ...modifiersOf(flags), target ?? ''].filter(Boolean).join(' ');
    });
}

const addTwice = '\nvoid add_twice(int left, int right)\n{\n    undefined4 sum;\n    \n    sum = add(left, right);\n    return;\n}\n';
const addTwiceMarks: Mark[] = [
    ['void', 'datatype'],
    ['add_twice', 'function_name', { type: 'function_name', name: 'add_twice', offset: '0x1a30' }],
    ['int', 'datatype'],
    ['left', 'function_parameter', { type: 'function_parameter', name: 'left' }],
    ['int', 'datatype'],
    ['right', 'function_parameter', { type: 'function_parameter', name: 'right' }],
    ['undefined4', 'datatype'],
    ['sum', 'local_variable', { type: 'local_variable', name: 'sum' }],
    ['sum', 'local_variable', { type: 'local_variable', name: 'sum' }],
    ['add', 'function_name', { type: 'function_name', name: 'add', offset: '0x1a20' }],
    ['left', 'function_parameter', { type: 'function_parameter', name: 'left' }],
    ['right', 'function_parameter', { type: 'function_parameter', name: 'right' }],
    ['return', 'keyword'],
];

test("code declares the function, numbers its parameters and locals and points a call at its callee's row", () => {
    const document = writeCode(addTwice, annotate(addTwice, addTwiceMarks), rows);

    expect(document.text.startsWith('void add_twice(int left, int right)\n')).toBe(true);
    expect(document.locals).toEqual(['int left', 'int right', 'undefined4 sum']);
    expect(describeTokens(addTwice, annotate(addTwice, addTwiceMarks))).toEqual([
        'void struct',
        'add_twice method declaration 3:1a30',
        'int struct',
        'left parameter declaration L:0',
        'int struct',
        'right parameter declaration L:1',
        'undefined4 struct',
        'sum local declaration L:2',
        'sum local L:2',
        'add method 3:1a20',
        'left parameter L:0',
        'right parameter L:1',
    ]);
});

test("a goto points at its label's line, which declares the label", () => {
    const code = 'void count_down(int value)\n{\n    if (10 < value) goto loc_1b3e;\n    value = value + -3;\nloc_1b3e:\n    return;\n}\n';
    const marks: Mark[] = [['if', 'keyword'], ['goto', 'keyword']];

    expect(describeTokens(code, annotate(code, marks))).toEqual(['loc_1b3e label L:0', 'loc_1b3e label declaration L:0']);
    expect(writeCode(code, annotate(code, marks), rows).locals).toEqual(['loc_1b3e']);
});

test('warnings move from the top of the c to a block at its end', () => {
    const code = '// WARNING: Removing unreachable block\n\nvoid f(void)\n{\n    return;\n}\n';
    const marks: Mark[] = [['//', 'comment'], ['WARNING:', 'comment'], ['void', 'datatype']];

    expect(writeCode(code, annotate(code, marks), rows).text).toBe('void f(void)\n{\n\treturn;\n}\n\n// WARNING: Removing unreachable block\n');
});

test('token offsets count utf-16 code units after other characters', () => {
    const code = 'void f(void)\n{\n    puts("größe");\n    next();\n}\n';
    const marks: Mark[] = [['void', 'datatype'], ['next', 'function_name', { type: 'function_name', name: 'next', offset: '0x1a20' }]];

    expect(describeTokens(code, annotate(code, marks))).toEqual(['void struct', 'next method 3:1a20']);
});

test('code has 1 tab for each level, its other spaces after the tabs and its tokens on their words', () => {
    const code = 'void f(int left)\n{\n    if (left == 0) {\n        puts("größe",\n          left);\n        next();\n    }\n}\n';
    const marks: Mark[] = [
        ['f', 'function_name', { type: 'function_name', name: 'f', offset: '0x1a30' }],
        ['left', 'function_parameter', { type: 'function_parameter', name: 'left' }],
        ['left', 'function_parameter', { type: 'function_parameter', name: 'left' }],
        ['left', 'function_parameter', { type: 'function_parameter', name: 'left' }],
        ['next', 'function_name', { type: 'function_name', name: 'next', offset: '0x1a20' }],
    ];

    expect(writeCode(code, annotate(code, marks), rows).text)
        .toBe('void f(int left)\n{\n\tif (left == 0) {\n\t\tputs("größe",\n\t\t  left);\n\t\tnext();\n\t}\n}\n');
    expect(describeTokens(code, annotate(code, marks))).toEqual([
        'f method declaration 3:1a30',
        'left parameter declaration L:0',
        'left parameter L:0',
        'left parameter L:0',
        'next method 3:1a20',
    ]);
});

test('only whole levels of 4 spaces at the start of a line become tabs', () => {
    const indents = [0, 1, 3, 4, 5, 7, 8, 11, 12];
    const code = `void f(void)\n{\n${indents.map(count => `${' '.repeat(count)}g(    0);\n`).join('')}    \n}\n`;

    const lines = writeCode(code, [], rows).text.split('\n').slice(2, -3);

    expect(lines).toEqual(['', ' ', '   ', '\t', '\t ', '\t   ', '\t\t', '\t\t   ', '\t\t\t'].map(indent => `${indent}g(    0);`));
});

test("a goto below other levels points at its label's line between lines with tabs", () => {
    const code = [
        'void f(int value)',
        '{',
        '    puts("größe😀");',
        '    do {',
        '        if (value == 0) {',
        '            goto loc_1b3e;',
        '        }',
        '        next();',
        'loc_1b3e:',
        '        value = value + -1;',
        '    } while (value != 0);',
        '    return;',
        '}',
        '',
    ].join('\n');
    const parameter: Mark = ['value', 'function_parameter', { type: 'function_parameter', name: 'value' }];
    const marks: Mark[] = [
        parameter,
        parameter,
        ['goto', 'keyword'],
        ['next', 'function_name', { type: 'function_name', name: 'next', offset: '0x1a20' }],
        parameter,
        parameter,
        parameter,
    ];

    expect(describeTokens(code, annotate(code, marks))).toEqual([
        'value parameter declaration L:0',
        'value parameter L:0',
        'loc_1b3e label L:1',
        'next method 3:1a20',
        'loc_1b3e label declaration L:1',
        'value parameter L:0',
        'value parameter L:0',
        'value parameter L:0',
    ]);
});

test("a prototype declares its function's name, also when its return type has the name", () => {
    const document = writePrototype('struct big *big(int value);', 'big', 70112, rows, 'method');

    expect(readTokens(document)[0]).toMatchObject({ start: 12, length: 3 });
});

test('a prototype declares its function and gives the size of its code', () => {
    const document = writePrototype('int big_sum(int value);', 'big_sum', 70112, rows, 'method');

    expect(document.text).toBe('int big_sum(int value);\n// 70,112 bytes of code, more than the engine decompiles.\n');
    expect(readTokens(document)).toEqual([{ start: 4, length: 7, kind: 'method', flags: flagsOf('', 'declaration'), target: '3:1a30' }]);
});
