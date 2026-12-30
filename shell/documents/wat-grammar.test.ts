import { expect, test } from 'bun:test';
import { OperatorCodeNames } from 'wasmparser/dist/esm/WasmParser.js';

interface Rule {
    name: string;
    match?: string;
    begin?: string;
    end?: string;
}

const grammar: { scopeName: string; patterns: { include: string }[]; repository: Record<string, Rule> } = await Bun.file(
    new URL('../grammars/wat.tmLanguage.json', import.meta.url),
).json();

// returns the words that the grammar colors in a line with their scopes, where the first rule wins at the same start
function colorLine(line: string): [text: string, scope: string][] {
    const rules = grammar.patterns.map(({ include }) => grammar.repository[include.slice(1)]);
    const words: [text: string, scope: string][] = [];
    for (let index = 0; index < line.length; ) {
        const found = rules.flatMap(({ name, match, begin, end }) => {
            const pattern = new RegExp(match ?? `${begin}(?:\\\\.|[^\\\\])*?(?:${end})`, 'g');
            pattern.lastIndex = index;
            const word = pattern.exec(line);

            return word ? [{ start: word.index, text: word[0], name }] : [];
        });
        if (found.length === 0) {
            break;
        }

        const { start, text, name } = found.reduce((first, next) => (next.start < first.start ? next : first));
        words.push([text, name.replace(/\.wat$/, '')]);
        index = start + text.length;
    }

    return words;
}

test("WAT grammar colors a function's first line", () => {
    expect(grammar.scopeName).toBe('source.wat');
    expect(colorLine('(func $area (param $width i32) (result f64)')).toEqual([
        ['func', 'storage.type'],
        ['$area', 'variable.other'],
        ['param', 'storage.type'],
        ['$width', 'variable.other'],
        ['i32', 'entity.name.type'],
        ['result', 'storage.type'],
        ['f64', 'entity.name.type'],
    ]);
});

test('WAT grammar colors every operator that wasmparser writes as a whole word', () => {
    const names = OperatorCodeNames.filter(name => name !== undefined && name !== '');
    const uncolored = names.filter(name => {
        const [[text, scope] = [], ...rest] = colorLine(`  ${name}`);

        return text !== name || rest.length > 0 || !['keyword.control', 'support.function.opcode'].includes(scope!);
    });

    expect(names.length).toBeGreaterThan(500);
    expect(uncolored).toEqual([]);
});

test('WAT grammar colors control flow apart from the other operators', () => {
    expect(colorLine('  br_if $label0')).toEqual([
        ['br_if', 'keyword.control'],
        ['$label0', 'variable.other'],
    ]);
    expect(colorLine('  return_call_indirect (type $type0)').slice(0, 2)).toEqual([
        ['return_call_indirect', 'keyword.control'],
        ['type', 'storage.type'],
    ]);
    expect(colorLine('  local.get $return')).toEqual([
        ['local.get', 'support.function.opcode'],
        ['$return', 'variable.other'],
    ]);
});

test('WAT grammar colors numbers and the attributes of a memory operator', () => {
    expect(colorLine('  i32.load8_u offset=16 align=2')).toEqual([
        ['i32.load8_u', 'support.function.opcode'],
        ['offset', 'entity.other.attribute-name'],
        ['16', 'constant.numeric'],
        ['align', 'entity.other.attribute-name'],
        ['2', 'constant.numeric'],
    ]);
    for (const number of ['0', '-12', '1.5', '-0.25', '1e+100', '0x1F', 'inf', '-inf', 'nan', '-nan:0x7fc001']) {
        expect(colorLine(`f64.const ${number}`)[1]).toEqual([number, 'constant.numeric']);
    }
});

test('WAT grammar colors the types and modifiers of the newer proposals', () => {
    expect(colorLine('(type $pair (sub final (struct (field $x (mut i8)) (field (ref null $pair)))))')).toEqual([
        ['type', 'storage.type'],
        ['$pair', 'variable.other'],
        ['sub', 'storage.type'],
        ['final', 'storage.modifier'],
        ['struct', 'storage.type'],
        ['field', 'storage.type'],
        ['$x', 'variable.other'],
        ['mut', 'storage.type'],
        ['i8', 'entity.name.type'],
        ['field', 'storage.type'],
        ['ref', 'storage.type'],
        ['null', 'storage.modifier'],
        ['$pair', 'variable.other'],
    ]);
    for (const type of ['v128', 'funcref', 'externref', 'nullexternref', 'exnref', 'i31ref', 'nofunc', 'extern', 'none', 'exn', 'noexn']) {
        expect(colorLine(`ref.null ${type}`)[1]).toEqual([type, 'entity.name.type']);
    }
    expect(colorLine('v128.const i32x4 0x1')[1]).toEqual(['i32x4', 'entity.name.type']);
});

test('WAT grammar colors strings and comments and leaves the words in them out', () => {
    expect(colorLine('(import "env" "a\\"b ;; func" (func $log))')).toEqual([
        ['import', 'storage.type'],
        ['"env"', 'string.quoted.double'],
        ['"a\\"b ;; func"', 'string.quoted.double'],
        ['func', 'storage.type'],
        ['$log', 'variable.other'],
    ]);
    expect(colorLine(";; the rest of the section isn't shown")).toEqual([[";; the rest of the section isn't shown", 'comment.line']]);
    expect(colorLine('(; 4 ;) end')).toEqual([
        ['(; 4 ;)', 'comment.block'],
        ['end', 'keyword.control'],
    ]);
});
