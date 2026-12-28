import { findRow } from '#contract/checking';
import { type Document, formatTarget, readTokens, type Token } from '#contract/document';
import { readRows } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { readFixture, useWasmEngine } from './testing';

const connect = useWasmEngine();

interface OpenModule {
    targetOf(path: string): string;
    read(path: string): Promise<Document>;
}

async function openModule(name: string): Promise<OpenModule> {
    const engine = connect();
    const file = await readFixture(name);
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    const keyOf = (path: string) => findRow(rows, path, file.name).key;

    return { targetOf: path => formatTarget({ fileId, key: keyOf(path) }), read: path => engine.read(fileId, keyOf(path), 'wat') };
}

// lists each token of the line that starts with the text as its text, kind, target and whether it declares
function describeLine(document: Document, lineStart: string): string[] {
    const start = document.text.startsWith(lineStart) ? 0 : document.text.indexOf(`\n${lineStart}`) + 1;
    const end = document.text.indexOf('\n', start);
    const describe = ({ start: tokenStart, length, kind, flags, target }: Token) => {
        const declares = modifiersOf(flags).includes('declaration') ? ' declaration' : '';

        return `${document.text.slice(tokenStart, tokenStart + length)} ${kind} ${target}${declares}`;
    };

    return readTokens(document).filter(token => token.start >= start && token.start < end).map(describe);
}

test("wasm engine points a function's calls and global uses at their rows and declares the function in its header", async () => {
    const shapes = await openModule('shapes.wasm');
    const document = await shapes.read('Functions.describe');

    expect(describeLine(document, '(func')[0]).toBe(`$describe function ${shapes.targetOf('Functions.describe')} declaration`);
    expect(describeLine(document, '  call $area')).toEqual([`$area function ${shapes.targetOf('Functions.area')}`]);
    expect(describeLine(document, '  call $log')).toEqual([`$log function ${shapes.targetOf('Imports.log')}`]);
    expect(describeLine(document, '  global.set $count')).toEqual([`$count variable ${shapes.targetOf('Globals.count')}`]);
});

test("wasm engine writes a function's parameters, locals and labels as locals that their first use declares", async () => {
    const document = await (await openModule('shapes-unnamed.wasm')).read('Functions.func2');
    const tokens = readTokens(document).filter(({ target }) => target?.startsWith('L:'));
    const text = ({ start, length }: Token) => document.text.slice(start, start + length);

    const declarations = tokens.filter(token => modifiersOf(token.flags).includes('declaration'));

    expect(declarations.map(token => `${text(token)} ${token.kind} ${token.target}`)).toEqual([
        '$var0 parameter L:0',
        '$var1 parameter L:1',
        '$var2 local L:2',
        '$label0 label L:3',
    ]);
    expect(document.locals).toEqual(['(param $var0 i32)', '(param $var1 i32)', '(local $var2 i32)', 'block $label0']);
    expect(tokens.filter(token => text(token) === '$label0').map(token => token.target)).toEqual(['L:3', 'L:3', 'L:3']);
});

test("wasm engine declares a section's entries in the section's document and the section in its title", async () => {
    const shapes = await openModule('shapes.wasm');
    const imports = await shapes.read('Imports');
    const data = await shapes.read('Data');

    expect(describeLine(imports, ';; Imports')).toEqual([`Imports section ${shapes.targetOf('Imports')} declaration`]);
    expect(describeLine(imports, '(func $log')).toEqual([`$log function ${shapes.targetOf('Imports.log')} declaration`]);
    expect(describeLine(data, '(data (i32.const 16)')).toEqual([`data resource ${shapes.targetOf('Data.data1')} declaration`]);
    expect(describeLine(await shapes.read('Exports'), '(export "area"')).toEqual([`$area function ${shapes.targetOf('Functions.area')}`]);
});

test("wasm engine points the names in the Functions section's document at the functions' own documents", async () => {
    const shapes = await openModule('shapes.wasm');
    const functions = await shapes.read('Functions');

    expect(describeLine(functions, ';; Functions')).toEqual([`Functions section ${shapes.targetOf('Functions')} declaration`]);
    expect(describeLine(functions, '(func $area')).toEqual([`$area function ${shapes.targetOf('Functions.area')}`]);
    expect(describeLine(functions, '(func $func4')).toEqual([`$func4 function ${shapes.targetOf('Functions.func4')}`]);
});
