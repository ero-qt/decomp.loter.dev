import { type Document, readTokens, type Token } from '#contract/document';
import type { Engine } from '#contract/engine';
import { readRows, type Row } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, test } from 'bun:test';
import { createDocumentCache } from './code';
import { disassembleFunction, disassemblePiece, type Disassembly, type DisassemblyRows } from './disassembly';
import { mountInMemory } from './files';
import { createNativeHandlers } from './handlers';
import type { NativeModule } from './module';
import { loadTestModule, readFixture, useNativeEngine } from './testing';

const connect = useNativeEngine();
await loadTestModule();

interface OpenFile {
    engine: Engine;
    fileId: number;
    rows: Row[];
}

async function openFile(name: string): Promise<OpenFile> {
    const engine = connect();
    const file = await readFixture(name);
    const fileId = await engine.open(file.name, file);

    return { engine, fileId, rows: readRows(await engine.list(fileId)) };
}

function findKey({ rows }: OpenFile, name: string): number {
    const row = rows.find(candidate => candidate.name === name);
    if (!row) {
        throw new Error(`the file doesn't list ${name}`);
    }

    return row.key;
}

function findToken(text: string, tokens: Token[], word: string, index = 0): Token | undefined {
    return tokens.filter(token => text.slice(token.start, token.start + token.length) === word)[index];
}

// reads until the engine wrote the whole document, because a long function's disassembly comes in pieces
async function readDisassembly(file: OpenFile, name: string): Promise<{ text: string; tokens: Token[]; locals: string[] }> {
    let document = await file.engine.read(file.fileId, findKey(file, name), 'assembly');
    while (document.isPartial) {
        document = await file.engine.read(file.fileId, findKey(file, name), 'assembly');
    }

    return { text: document.text, tokens: readTokens(document), locals: document.locals };
}

test("disassembly of add shows its ret after the ret's address", async () => {
    const { text } = await readDisassembly(await openFile('shapes-x64.so'), 'add');

    expect(text).toContain('\n00001a23  ret\n');
}, 120000);

test("disassembly of add starts with add's signature, whose name declares add's row", async () => {
    const file = await openFile('shapes-x64.so');
    const { text, tokens } = await readDisassembly(file, 'add');
    const token = findToken(text, tokens, 'add');

    expect(text).toStartWith('; int add(int left, int right)\n');
    expect(token).toMatchObject({ start: '; int '.length, kind: 'method', target: `${file.fileId}:${findKey(file, 'add').toString(16)}` });
    expect(modifiersOf(token!.flags)).toEqual(['declaration']);
}, 120000);

test("a call in rect_area's disassembly shows the callee's full name and points at the callee's row", async () => {
    const file = await openFile('shapes-x64.so');
    const { text, tokens } = await readDisassembly(file, 'rect_area');

    expect(text).toContain('  call geometry::Rect::area\n');
    expect(findToken(text, tokens, 'geometry::Rect::area')).toMatchObject({
        kind: 'method',
        flags: 0,
        target: `${file.fileId}:${findKey(file, 'area').toString(16)}`,
    });
}, 120000);

test("a jump inside count_down shows a label, which the address of the jump's target line declares", async () => {
    const { text, tokens, locals } = await readDisassembly(await openFile('shapes-x64.so'), 'count_down');
    const label = locals.indexOf('loc_1b3e');
    const described = tokens.filter(token => token.target === `L:${label}`).map(token => {
        return [text.slice(token.start, token.start + token.length), token.kind, modifiersOf(token.flags)];
    });

    expect(text).toContain('  jnle loc_1b3e\n');
    expect(described).toEqual([
        ['loc_1b3e', 'label', []],
        ['00001b3e', 'label', ['declaration']],
    ]);
}, 120000);

// runs a step with the function at an address of a fixture's file in a session of its own, whose `findRow` doesn't find a row
async function withFunction<Result>(
    name: string,
    address: bigint,
    run: (module: NativeModule, session: number, rows: DisassemblyRows) => Promise<Result>,
): Promise<Result> {
    const module = await loadTestModule();
    const file = await readFixture(name);
    const mounted = await mountInMemory(module.fs, `/files/disassembly-${name}-${address}`, 'binary', file);
    const session = module.newSession();
    module.openSession(session, mounted.path);

    try {
        return await run(module, session, { fileId: 1, address, findRow: () => undefined });
    } finally {
        module.freeSession(session);
        mounted.unmount();
    }
}

// reads the pieces of a function's disassembly, the first with `firstPieceBytes` of code, until the document is whole
async function readPieces(module: NativeModule, session: number, rows: DisassemblyRows, firstPieceBytes: number): Promise<Document[]> {
    const disassemblies = createDocumentCache<Disassembly>();
    const signal = new AbortController().signal;
    const read = async () => (await disassemblePiece(module, session, rows, signal, disassemblies, 1, firstPieceBytes)).value!;

    const pieces = [await read()];
    while (pieces.at(-1)!.isPartial) {
        pieces.push(await read());
    }

    return pieces;
}

test("rect_area's disassembly in pieces of 8 bytes and then twice the piece before shows more lines with each read", async () => {
    const pieces = await withFunction('shapes-x64.so', 0x1a40n, (module, session, rows) => readPieces(module, session, rows, 8));
    const lineCounts = pieces.map(({ text }) => text.split('\n').length - 1);

    expect(pieces[0].text.split('\n')).toEqual([
        '; long rect_area(int width, int height)',
        '00001a40  push r15',
        '00001a42  push r14',
        '00001a44  push rbx',
        '00001a45  sub rsp, 0x10',
        '',
    ]);
    expect(pieces.map(({ isPartial }) => isPartial === true)).toEqual([true, true, true, false]);
    expect(lineCounts).toEqual([...lineCounts].sort((first, second) => first - second));
    expect(new Set(lineCounts).size).toBe(pieces.length);
    expect(pieces.every((piece, index) => piece.text.startsWith(pieces[index - 1]?.text ?? ''))).toBe(true);
}, 120000);

test("the last piece of count_down's disassembly is the document that a read in 1 piece writes", async () => {
    const [pieces, whole] = await withFunction('shapes-x64.so', 0x1b30n, async (module, session, rows) => {
        const whole = await disassembleFunction(module, session, rows, new AbortController().signal);

        return [await readPieces(module, session, rows, 4), whole.value!] as const;
    });

    expect(pieces.length).toBeGreaterThan(2);
    expect(pieces.at(-1)).toEqual(whole);
    expect(whole.isPartial).toBeUndefined();
}, 120000);

test("a piece of count_down's disassembly links a jump's label before the label's line comes, and its tokens fit its text", async () => {
    const pieces = await withFunction('shapes-x64.so', 0x1b30n, (module, session, rows) => readPieces(module, session, rows, 4));
    const described = pieces.map(piece => readTokens(piece).map(token => {
        return [piece.text.slice(token.start, token.start + token.length), modifiersOf(token.flags).join()];
    }));
    const firstWithJump = described.findIndex(tokens => tokens.some(([word]) => word === 'loc_1b3e'));
    const firstWithLine = pieces.findIndex(({ text }) => text.includes('\n00001b3e  '));

    expect(firstWithJump).toBeGreaterThanOrEqual(0);
    expect(described[firstWithJump]).toContainEqual(['loc_1b3e', '']);
    expect(described.at(-1)).toContainEqual(['00001b3e', 'declaration']);
    expect(described.slice(0, firstWithLine).flat()).not.toContainEqual(['00001b3e', 'declaration']);
}, 120000);

test('a function whose analysis Rizin cut ends with a note of the instructions that the engine shows', async () => {
    const text = await withFunction('shapes-x64.so', 0x1a40n, async (module, session, rows) => {
        const cut: NativeModule = { ...module, prepareFunction: (...args) => ({ ...module.prepareFunction(...args)!, isCut: true }) };

        return (await disassembleFunction(cut, session, rows, new AbortController().signal)).value!.text;
    });

    const note = '; The function is longer, but the engine only shows its first 30 instructions.';

    expect(text.split('\n').slice(-3)).toEqual(['00001aa0  ret', note, '']);
}, 120000);

test("a read after a canceled read of big_sum's disassembly goes on after the chunks that the canceled read wrote", async () => {
    const module = await loadTestModule();
    const controller = new AbortController();
    const counts = { chunks: 0 };
    const watched: NativeModule = {
        ...module,
        disassemble(session, address, size, maxBytes) {
            if (++counts.chunks === 3) {
                controller.abort();
            }

            return module.disassemble(session, address, size, maxBytes);
        },
    };
    const signal = new AbortController().signal;
    const file = await readFixture('big-x64.so');
    const readAll = async (handlers: ReturnType<typeof createNativeHandlers>, firstSignal: AbortSignal) => {
        await handlers.open(1, file.name, file, signal);
        const bigSum = readRows((await handlers.list(1, signal)).value!).find(row => row.name === 'big_sum')!;
        await Promise.resolve(handlers.read(1, bigSum.key, 'assembly', firstSignal)).catch(() => undefined);

        const pieces = [(await handlers.read(1, bigSum.key, 'assembly', signal)).value!];
        while (pieces.at(-1)!.isPartial) {
            pieces.push((await handlers.read(1, bigSum.key, 'assembly', signal)).value!);
        }

        return pieces;
    };

    const afterCancel = await readAll(createNativeHandlers(async () => watched, mountInMemory), controller.signal);
    const uncanceled = await readAll(createNativeHandlers(async () => module, mountInMemory), signal);

    expect(afterCancel[0].isPartial).toBe(true);
    expect(afterCancel[0].text.length).toBeLessThan(uncanceled[0].text.length);
    expect(uncanceled[0].text.startsWith(afterCancel[0].text)).toBe(true);
    // a first piece of 64 KB alone has about 20,000 lines, and the canceled read's 3 chunks add about 7,000
    expect(afterCancel[0].text.split('\n').length).toBeGreaterThan(24000);
    expect(afterCancel.at(-1)!.text).toBe(uncanceled.at(-1)!.text);
}, 120000);

test('disassembly of big_sum, a function of 188,168 bytes, decodes every instruction of its long blocks without a cut', async () => {
    const { text } = await readDisassembly(await openFile('big-x64.so'), 'big_sum');
    const instructions = text.trimEnd().split('\n').slice(1);
    const addresses = instructions.map(line => parseInt(line.slice(0, 8), 16));

    expect(instructions.filter(line => !/^[0-9a-f]{8}  [a-z]/.test(line) || /\b(invalid|undefined)\b/.test(line))).toEqual([]);
    expect(addresses.at(-1)! - addresses[0]).toBeGreaterThan(188_000);
}, 120000);

test('32-bit ARM code disassembles', async () => {
    const { text } = await readDisassembly(await openFile('extras-arm.so'), 'extras_name');

    expect(text).toContain('  add r0, pc, r0\n');
    expect(text).toContain('  bx lr\n');
}, 120000);

test("read refuses the disassembly of MIPS code, which the engine's disassembler doesn't read", async () => {
    const file = await openFile('extras-mips.so');

    await expect(file.engine.read(file.fileId, findKey(file, 'extras_name'), 'assembly')).rejects.toThrow(
        "The native engine can't disassemble MIPS code.",
    );
}, 120000);

test("a call in scale_twice shows extras::scale and points at its row, also in a file at a high image base", async () => {
    for (const name of ['extras-x64.so', 'extras-high.so']) {
        const file = await openFile(name);
        const { text, tokens } = await readDisassembly(file, 'scale_twice');
        const keys = file.rows.filter(row => row.name === 'scale').map(row => `${file.fileId}:${(row.key >>> 0).toString(16)}`);

        expect(text).toContain('  call extras::scale\n');
        expect(keys).toContain(findToken(text, tokens, 'extras::scale')?.target ?? '');
    }
}, 120000);

test("a call of an import's stub shows the import's name and points at its row, and keeps Rizin's name without a row", async () => {
    const file = await openFile('extras-x64.so');
    const { text, tokens } = await readDisassembly(file, 'calls_external');
    const arm = await readDisassembly(await openFile('extras-arm.so'), 'calls_external');

    expect(findToken(text, tokens, 'external_value')).toMatchObject({
        kind: 'method',
        flags: 0,
        target: `${file.fileId}:${(findKey(file, 'external_value') >>> 0).toString(16)}`,
    });
    expect(arm.text).toContain('  bl fcn.00010440\n');
}, 120000);

test("a canceled disassembly of big_sum stops after the chunk that the glue disassembles, inside the engine's cancel limit", async () => {
    const module = await loadTestModule();
    const controller = new AbortController();
    const counts = { chunks: 0 };
    let abortedAt = 0;
    const watched: NativeModule = {
        ...module,
        disassemble(session, address, size, maxBytes) {
            if (++counts.chunks === 2) {
                controller.abort();
                abortedAt = performance.now();
            }

            return module.disassemble(session, address, size, maxBytes);
        },
    };
    const handlers = createNativeHandlers(async () => watched, mountInMemory);
    const file = await readFixture('big-x64.so');
    const signal = new AbortController().signal;
    await handlers.open(1, file.name, file, signal);
    const bigSum = readRows((await handlers.list(1, signal)).value!).find(row => row.name === 'big_sum')!;

    await expect(handlers.read(1, bigSum.key, 'assembly', controller.signal)).rejects.toThrow();
    expect(counts.chunks).toBe(2);
    expect(performance.now() - abortedAt).toBeLessThan(2000);
}, 120000);

test("disassembly of Rect writes the struct and its static member as comment lines, then its methods' code", async () => {
    const file = await openFile('shapes-x64.so');
    const { text, tokens } = await readDisassembly(file, 'Rect');

    expect(text).toStartWith(
        '; struct Rect {\n;     int width_;\n;     int height_;\n; };\n; extern undefined4 geometry::Rect::count; // 0x3c68\n\n',
    );
    expect(text).toContain('\n; long geometry::Rect::area(const struct Rect *this, int scale)\n00001990  movsxd rax, dword [rdi]\n');
    expect(findToken(text, tokens, 'Rect')).toMatchObject({ kind: 'class', target: `${file.fileId}:${(findKey(file, 'Rect') >>> 0).toString(16)}` });
}, 120000);
