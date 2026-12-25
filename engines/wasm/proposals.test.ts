import { findRow } from '#contract/checking';
import { formatTarget, readTokens } from '#contract/document';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { useWasmEngine, writeModule } from './testing';

const connect = useWasmEngine();

// writes a module with a struct type, a tag and a function that makes a struct and throws the tag, in bytes because
// the wat2wasm of Ubuntu's wabt 1.0.34 doesn't build the GC and exception handling proposals
function writeProposalsModule(): Uint8Array<ArrayBuffer> {
    const structType = [0x5f, 1, 0x7f, 1];
    const emptyFunctionType = [0x60, 0, 0];
    const body = [0, 0x41, 1, 0xfb, 0x00, 0, 0x1a, 0x08, 0, 0x0b];

    return writeModule([
        [1, [2, ...structType, ...emptyFunctionType]],
        [3, [1, 1]],
        [13, [1, 0, 1]],
        [10, [1, body.length, ...body]],
    ]);
}

test('wasm engine lists a struct type and a tag, and links them in the code of a function that uses them', async () => {
    const engine = connect();
    const file = new File([writeProposalsModule()], 'proposals.wasm');
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    const targetOf = (path: string) => formatTarget({ fileId, key: findRow(rows, path, file.name).key });

    const document = await engine.read(fileId, findRow(rows, 'Functions.func0', file.name).key, 'wat');
    const targets = Object.fromEntries(readTokens(document).map(({ start, length, target }) => [document.text.slice(start, start + length), target]));

    expect(rows.map(row => `${row.kind} ${row.name} ${row.detail}`.trimEnd())).toEqual([
        'section Types',
        'struct type0 struct',
        'struct type1 ()',
        'section Functions',
        'function func0 ()',
        'section Tags',
        'event tag0',
    ]);
    expect(document.text).toContain('struct.new $type0');
    expect(document.text).toContain('throw $tag0');
    expect(targets).toMatchObject({ $type0: targetOf('Types.type0'), $tag0: targetOf('Tags.tag0') });
});
