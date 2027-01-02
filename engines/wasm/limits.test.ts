import { findRow } from '#contract/checking';
import { formatTarget, readTokens, type Token } from '#contract/document';
import { readRows, type Row } from '#contract/rows';
import { expect, test } from 'bun:test';
import { readModule, writeLeb } from './module';
import { useWasmEngine, writeModule } from './testing';
import { writeWat } from './wat';

type Section = [id: number, bytes: number[]];

const connect = useWasmEngine();
// a list's count that is far higher than the bytes after it
const highCount = [0xff, 0xff, 0xff, 0xff, 0x0f];
const emptyFunctionType: Section = [1, [1, 0x60, 0, 0]];
const oneFunction: Section = [3, [1, 0]];

// writes a text as its length and its bytes, like the fields of an import
function writeText(text: string): number[] {
    return [...writeLeb(text.length), ...Buffer.from(text)];
}

function writeNameSection(id: number, names: number[]): Section {
    return [0, [...writeText('name'), id, ...writeLeb(names.length), ...names]];
}

async function openModule(sections: Section[]) {
    const engine = connect();
    const fileId = await engine.open('module.wasm', new File([writeModule(sections)], 'module.wasm'));
    const rows = readRows(await engine.list(fileId));
    const targetOf = (path: string) => formatTarget({ fileId, key: findRow(rows, path, 'module.wasm').key });

    return { engine, rows, targetOf, read: (path: string) => engine.read(fileId, findRow(rows, path, 'module.wasm').key, 'wat') };
}

function listNames(rows: Row[], section: string): string[] {
    return rows.filter(row => rows[row.parent]?.name === section).map(row => row.name);
}

function readWord(text: string, { start, length }: Token): string {
    return text.slice(start, start + length);
}

test('wasm engine refuses a module with a list whose count is too high', async () => {
    const lists: Record<string, Section[]> = {
        types: [[1, highCount]],
        params: [[1, [1, 0x60, ...highCount]]],
        imports: [[2, highCount]],
        functions: [emptyFunctionType, [3, [...highCount, 0]]],
        tables: [[4, highCount]],
        memories: [[5, highCount]],
        tags: [[13, highCount]],
        globals: [[6, highCount]],
        exports: [[7, highCount]],
        elements: [[9, highCount]],
        data: [[11, highCount]],
    };

    for (const [name, sections] of Object.entries(lists)) {
        const message = await openModule(sections).then(() => 'opened', (error: Error) => error.message);

        expect([name, message]).toEqual([name, expect.stringMatching(/^The engine can't read module\.wasm: /)]);
    }
});

test('wasm engine opens a module whose name section is damaged with the names before the damage', async () => {
    const functions: Section[] = [emptyFunctionType, oneFunction, [10, [1, 2, 0, 0x0b]]];

    expect(listNames((await openModule([...functions, writeNameSection(1, highCount)])).rows, 'Functions')).toEqual(['func0']);
    expect(listNames((await openModule([...functions, [0, [...writeText('name'), 1, 100, 1]]])).rows, 'Functions')).toEqual(['func0']);

    const names = [1, 5, 1, 0, ...writeText('run'), 2, ...writeLeb(highCount.length), ...highCount];
    expect(listNames((await openModule([...functions, [0, [...writeText('name'), 1, 6, ...names.slice(2)]]])).rows, 'Functions')).toEqual(['run']);
});

test('wasm engine refuses a module with 2 sections of the same kind and a module that uses an unknown kind of export', async () => {
    await expect(openModule([emptyFunctionType, emptyFunctionType])).rejects.toThrow("The engine can't read module.wasm: The module has 2 sections for its types.");
    await expect(openModule([[7, [1, 1, 0x61, 9, 0]]])).rejects.toThrow("The engine can't read module.wasm: the module is damaged");
});

test('wasm engine gives thousands of functions with the same name a number each', async () => {
    const count = 20000;
    const names = Array.from({ length: count }, (_, index) => [...writeLeb(index), 1, 0x66]).flat();
    const { rows } = await openModule([emptyFunctionType, [3, [...writeLeb(count), ...new Array<number>(count).fill(0)]], writeNameSection(1, [...writeLeb(count), ...names])]);

    const found = listNames(rows, 'Functions');
    expect(found.slice(0, 3)).toEqual(['f', 'f_1', 'f_2']);
    expect(new Set(found).size).toBe(count);
}, 5000);

test('wasm engine stops the text of a function with millions of locals or with deep blocks', async () => {
    const locals = [1, ...writeLeb(0x0fffffff), 0x7f, 0x0b];
    const blocks = [0, ...new Array<number[]>(20000).fill([0x02, 0x40]).flat(), ...new Array<number>(20001).fill(0x0b)];
    for (const body of [locals, blocks]) {
        const { read } = await openModule([emptyFunctionType, oneFunction, [10, [1, ...writeLeb(body.length), ...body]]]);
        const { text } = await read('Functions.func0');

        expect(text.length).toBeLessThan(10 * 1024 * 1024 + 100);
        expect(text.startsWith('(func $func0\n')).toBeTrue();
        expect(text.endsWith("\n;; the rest of the function isn't shown\n")).toBeTrue();
    }
}, 20000);

test('wasm engine links the names of a line with 200,000 functions', async () => {
    const count = 200000;
    const functions = new Array<number>(count).fill(0);
    const { read } = await openModule([emptyFunctionType, oneFunction, [9, [1, 0, 0x41, 0, 0x0b, ...writeLeb(count), ...functions]]]);

    expect(readTokens(await read('Elements')).filter(token => token.kind === 'function')).toHaveLength(count);
}, 5000);

test("wasm engine's search for users goes on after an operator that wasmparser throws for", async () => {
    // an `if` with a damaged type and an `f32.const` without its bytes, each after a call of function 0
    const bodies = [[0, 0x0b], [0, 0x10, 0, 0x04, 0x53, 0x0b], [0, 0x10, 0, 0x43, 0x0b], [0, 0x10, 0, 0x0b]];
    const code = bodies.flatMap(body => [body.length, ...body]);
    const { engine, targetOf } = await openModule([emptyFunctionType, [3, [4, 0, 0, 0, 0]], [10, [4, ...code]]]);

    const users = await engine.findReferences(targetOf('Functions.func0'), 'wat');
    expect(users.map(({ user }) => user)).toEqual([1, 2, 3].map(index => targetOf(`Functions.func${index}`)));
});

test('wasm engine keeps the module and the field of an import apart when they have dots', async () => {
    const { engine, rows, targetOf } = await openModule([emptyFunctionType, [2, [1, ...writeText('./app_bg.js'), ...writeText('fd.write'), 0, 0]]]);

    expect(rows.filter(row => row.kind === 'reference').map(row => [row.name, row.detail])).toEqual([['fd.write', './app_bg.js.fd.write ()']]);
    expect((await engine.describe(targetOf('Imports.fd.write'), 'wat'))?.text).toBe('(import "./app_bg.js" "fd.write" (func $fd.write))');
});

test("wasm engine declares the types of a recursion group and leaves out the names of a struct's fields", async () => {
    const struct = [0x5f, 2, 0x7f, 1, 0x64, 0, 0];
    const functionType = [0x60, 1, 0x64, 0, 0];
    // reads field 0 of parameter 0, in a function named like the field
    const body = [0, 0x20, 0, 0xfb, 0x02, 0, 0, 0x1a, 0x0b];
    const { read, targetOf } = await openModule([
        [1, [1, 0x4e, 2, ...struct, ...functionType]],
        [3, [1, 1]],
        [10, [1, body.length, ...body]],
        writeNameSection(1, [1, 0, ...writeText('field0')]),
    ]);
    const types = await read('Types');
    const code = await read('Functions.field0');

    const typeLines = types.text.split('\n');
    expect(typeLines.filter(line => line.startsWith('\t')).map(line => line.split(' ', 2).join(' '))).toEqual(['\t(type $type0', '\t(type $type1']);
    expect(types.text).not.toMatch(/^\t* /m);

    const typeTokens = readTokens(types);
    const declared = typeTokens.filter(token => token.flags !== 0).map(token => [readWord(types.text, token), token.target]);
    expect(declared).toEqual([['Types', targetOf('Types')], ['$type0', targetOf('Types.type0')], ['$type1', targetOf('Types.type1')]]);
    expect(typeTokens.some(token => readWord(types.text, token).startsWith('$field'))).toBeFalse();
    expect(readTokens(code).filter(token => token.target === targetOf('Functions.field0'))).toHaveLength(1);
    expect(code.locals).toEqual(['(param $var0 (ref $type0))']);
});

test('wasm engine points the names in nested blocks at their entries and labels', async () => {
    // loop, if, a call of function 0, else, a branch to the loop
    const body = [0, 0x03, 0x40, 0x41, 1, 0x04, 0x40, 0x10, 0, 0x05, 0x0c, 1, 0x0b, 0x0b, 0x0b];
    const { read, targetOf } = await openModule([emptyFunctionType, oneFunction, [10, [1, body.length, ...body]]]);
    const document = await read('Functions.func0');

    expect(document.text.split('\n')).toEqual([
        '(func $func0',
        '\tloop $label0',
        '\t\ti32.const 1',
        '\t\tif',
        '\t\t\tcall $func0',
        '\t\telse',
        '\t\t\tbr $label0',
        '\t\tend',
        '\tend $label0',
        ')',
        '',
    ]);
    expect(readTokens(document).map(token => [readWord(document.text, token), token.target, token.flags !== 0])).toEqual([
        ['$func0', targetOf('Functions.func0'), true],
        ['$label0', 'L:0', true],
        ['$func0', targetOf('Functions.func0'), false],
        ['$label0', 'L:0', false],
        ['$label0', 'L:0', false],
    ]);
    expect(document.locals).toEqual(['loop $label0']);
});

test('wasm engine writes a function with deep blocks whole when the text is as long as the limit', async () => {
    const depth = 300;
    const body = [0, ...new Array<number[]>(depth).fill([0x02, 0x40]).flat(), ...new Array<number>(depth + 1).fill(0x0b)];
    const bytes = writeModule([emptyFunctionType, oneFunction, [10, [1, ...writeLeb(body.length), ...body]]]);
    const module = readModule(bytes);
    const readFunction = (maxLength?: number) => writeWat(bytes, module, module.entries.function[0], async () => {}, maxLength);

    const whole = await readFunction();
    const lines = whole.split('\n');
    expect(lines[depth]).toBe(`${'\t'.repeat(depth)}block`);
    expect(await readFunction(whole.length)).toBe(whole);
    expect(await readFunction(whole.length - 1)).toBe(`${lines.slice(0, -2).join('\n')}\n;; the rest of the function isn't shown\n`);
});

test('wasm engine writes the line ends in names and data as escapes, so no line starts inside a string', async () => {
    const text = 'a\n    b\r\n  c';
    const { read } = await openModule([
        emptyFunctionType,
        [2, [1, ...writeText(text), ...writeText(text), 0, 0]],
        oneFunction,
        [7, [1, ...writeText(text), 0, 1]],
        [10, [1, 2, 0, 0x0b]],
        [11, [1, 1, ...writeText(text)]],
    ]);

    for (const section of ['Imports', 'Exports', 'Data']) {
        const lines = (await read(section)).text.split('\n');

        expect(lines).toHaveLength(3);
        expect(lines[1]).toMatch(/^\(.*a.*    b.*  c.*\)$/);
    }
});

test('wasm engine gives a label another name than a parameter', async () => {
    const body = [0, 0x02, 0x40, 0x0c, 0, 0x0b, 0x0b];
    const localNames = [1, 0, 1, 0, ...writeText('label0')];
    const { read } = await openModule([[1, [1, 0x60, 1, 0x7f, 0]], oneFunction, [10, [1, body.length, ...body]], writeNameSection(2, localNames)]);
    const { text, locals } = await read('Functions.func0');

    expect(text).toContain('block $label0_1');
    expect(locals).toEqual(['(param $label0 i32)', 'block $label0_1']);
});
