import { type Document, formatTarget, type Token, writeTokens } from '#contract/document';
import { failed, ok, type Reply } from '#contract/reply';
import { flagsOf, type Kind } from '#contract/symbols';
import { createYielder } from '../shared/yielding';
import type { CodeRows, DocumentCache } from './code';
import type { Block, GlueInstruction, NativeModule } from './module';
import { readArchitecture } from './sleigh';

/** The rows of the function's file, which a call or jump points at, with each row's full name. */
export interface DisassemblyRows extends CodeRows {
    /** Returns the key, kind and full name, like `geometry::Rect::area`, of the row at an address. */
    findRow(address: bigint): { key: number; kind: Kind; name?: string } | undefined;
}

/** An instruction with a text that uses the names of symbols and with the raw text. */
interface Instruction {
    disasm: string;
    opcode: string;
    jump?: bigint;
}

// the code of a function's first piece, which takes about 0.2 s and covers nearly every function in 1 read, where
// each later piece has twice the code of the piece before, so the reads of a long function stay few
const firstPieceBytes = 64 * 1024;
// the bytes that 1 call of the glue disassembles before the engine yields, because the glue takes about 20 ms for
// 8 KB and a cancel then gets through well inside the native engine's cancel limit of 2 s
const chunkBytes = 8 * 1024;
// the architectures that the module's disassembler reads, which only has Rizin's x86 and ARM plugins
const disassembledArchitectures = ['x86', 'arm'];
const declaration = flagsOf('', 'declaration');

/** Returns a refusal for a session's file whose architecture the module's disassembler doesn't read. */
export function checkArchitecture(module: NativeModule, session: number): Reply<undefined> {
    const { arch, name } = readArchitecture(module, session);

    return disassembledArchitectures.includes(arch) ? ok(undefined) : failed(`The native engine can't disassemble ${name} code.`);
}

// writes the signature as a comment line, whose name declares the function's row when the signature has the name
function writeHeader(signature: string, name: string, rows: DisassemblyRows): { line: string; tokens: Token[] } {
    const prototype = signature.replace(/;$/, '');
    const parameters = prototype.indexOf('(');
    // finds the name before the parameters, because the return type can have the same word
    const start = parameters < 0 ? -1 : prototype.lastIndexOf(name, parameters - name.length);
    const line = start < 0 ? `; ${name}` : `; ${prototype}`;
    const row = rows.findRow(rows.address);
    if (!row) {
        return { line, tokens: [] };
    }

    const target = formatTarget({ fileId: rows.fileId, key: row.key });

    return { line, tokens: [{ start: '; '.length + Math.max(0, start), length: name.length, kind: row.kind, flags: declaration, target }] };
}

/**
 * Writes an instruction's text, where a call or jump to a function with a row shows the function's full name. A jump
 * to a block of the function shows the label of its target. Returns where the name starts in the text.
 */
function writeInstruction(
    { disasm, opcode, jump }: Instruction,
    blockStarts: Set<bigint>,
    rows: DisassemblyRows,
): { text: string; name?: { at: number; length: number; kind: Kind; target?: string; label?: bigint } } {
    const jumpText = jump === undefined ? '' : `0x${jump.toString(16)}`;
    const at = jump === undefined ? -1 : opcode.indexOf(jumpText);
    if (jump === undefined || at < 0) {
        return { text: disasm };
    }

    const replace = (name: string) => opcode.slice(0, at) + name + opcode.slice(at + jumpText.length);
    const row = rows.findRow(jump);
    if (row?.name !== undefined) {
        const target = formatTarget({ fileId: rows.fileId, key: row.key });

        return { text: replace(row.name), name: { at, length: row.name.length, kind: row.kind, target } };
    }
    if (!blockStarts.has(jump)) {
        return { text: disasm };
    }

    const label = `loc_${jump.toString(16)}`;

    return { text: replace(label), name: { at, length: label.length, kind: 'label', label: jump } };
}

/**
 * A function's disassembly that the engine writes a piece at a time, with the text of the pieces so far and where the
 * next piece starts.
 */
export interface Disassembly {
    text: string;
    /** The header's token and the tokens of the calls and jumps, in the text's order. */
    tokens: Token[];
    locals: string[];
    blocks: Block[];
    /** The index of the block that the next piece starts in. */
    blockIndex: number;
    /** The address in that block where the next piece starts, or `undefined` at the block's start. */
    at?: bigint;
    /** The hex digits of each line's address. */
    width: number;
    /** The start of the line of each block's first instruction in the text, where a jump inside the function goes. */
    lineStarts: Map<bigint, number>;
    blockStarts: Set<bigint>;
    /** The target of the label of each address that a jump goes to. */
    labels: Map<bigint, string>;
    instructionCount: number;
    nextPieceBytes: number;
    isCut: boolean;
}

function startDisassembly(module: NativeModule, session: number, rows: DisassemblyRows, pieceBytes: number): Disassembly | undefined {
    const prepared = module.prepareFunction(session, rows.address);
    if (!prepared) {
        return undefined;
    }

    const blocks = module.listBlocks(session, rows.address);
    const last = blocks.at(-1);
    const header = writeHeader(prepared.signature, prepared.name, rows);

    return {
        text: `${header.line}\n`,
        tokens: header.tokens,
        locals: [],
        blocks,
        blockIndex: 0,
        width: Math.max(8, last ? (last.address + BigInt(Math.max(last.size, 1) - 1)).toString(16).length : 0),
        lineStarts: new Map(),
        blockStarts: new Set(blocks.map(block => block.address)),
        labels: new Map(),
        instructionCount: 0,
        nextPieceBytes: pieceBytes,
        isCut: prepared.isCut === true,
    };
}

function isDone({ blocks, blockIndex }: Disassembly): boolean {
    return blockIndex >= blocks.length;
}

// adds the lines and tokens of a chunk's instructions, with the label of each jump to a block of the function
function addInstructions(disassembly: Disassembly, instructions: GlueInstruction[], rows: DisassemblyRows) {
    const { tokens, locals, labels, lineStarts, blockStarts, width } = disassembly;
    const lines: string[] = [];
    let lineStart = disassembly.text.length;
    for (const { addr, text, opcode, jump } of instructions) {
        const offset = BigInt(addr);
        const written = writeInstruction({ disasm: text, opcode, jump: jump === undefined ? undefined : BigInt(jump) }, blockStarts, rows);
        const line = `${offset.toString(16).padStart(width, '0')}  ${written.text}`;
        if (blockStarts.has(offset)) {
            lineStarts.set(offset, lineStart);
        }

        const { name } = written;
        if (name?.label !== undefined) {
            const label = labels.get(name.label) ?? `L:${locals.push(`loc_${name.label.toString(16)}`) - 1}`;
            labels.set(name.label, label);
            tokens.push({ start: lineStart + width + 2 + name.at, length: name.length, kind: 'label', flags: 0, target: label });
        } else if (name) {
            tokens.push({ start: lineStart + width + 2 + name.at, length: name.length, kind: name.kind, flags: 0, target: name.target ?? null });
        }

        lines.push(line);
        lineStart += line.length + 1;
    }

    disassembly.text += lines.map(line => `${line}\n`).join('');
    disassembly.instructionCount += instructions.length;
}

/**
 * Disassembles the next code of a function, about `maxBytes` of it, in chunks, and gives the worker's message loop a
 * turn between chunks. Throws once the signal aborts, after the chunk before, whose lines stay.
 */
async function disassembleMore(
    module: NativeModule,
    session: number,
    disassembly: Disassembly,
    rows: DisassemblyRows,
    maxBytes: number,
    signal: AbortSignal,
) {
    const yieldTurn = createYielder(signal);
    for (let bytes = 0; bytes < maxBytes && !isDone(disassembly); ) {
        await yieldTurn();

        const block = disassembly.blocks[disassembly.blockIndex];
        const end = block.address + BigInt(block.size);
        const at = disassembly.at ?? block.address;
        const instructions = module.disassemble(session, at, Number(end - at), Math.min(chunkBytes, maxBytes - bytes));
        addInstructions(disassembly, instructions, rows);

        const last = instructions.at(-1);
        const next = last ? BigInt(last.addr) + BigInt(last.size) : end;
        bytes += Number(next - at);
        disassembly.at = next < end ? next : undefined;
        disassembly.blockIndex += next < end ? 0 : 1;
    }
}

// writes the document of the pieces so far, in which the address of a shown line declares the label of a jump to it
function writeDocument(disassembly: Disassembly): Document {
    const { text, tokens, locals, labels, lineStarts, width, instructionCount, isCut } = disassembly;
    const declarations: Token[] = [];
    for (const [address, label] of labels) {
        const start = lineStarts.get(address);
        if (start !== undefined) {
            declarations.push({ start, length: width, kind: 'label', flags: declaration, target: label });
        }
    }

    const sorted = [...tokens, ...declarations].sort((first, second) => first.start - second.start);
    if (!isDone(disassembly)) {
        return { ...writeTokens(text, sorted, [...locals]), isPartial: true };
    }

    const count = instructionCount.toLocaleString('en');
    const note = isCut ? `; The function is longer, but the engine only shows its first ${count} instructions.\n` : '';

    return writeTokens(`${text}${note}`, sorted, [...locals]);
}

/**
 * Disassembles the blocks of the function at the address of `rows` in address order, each instruction after its
 * address, below the function's signature. A call or jump to another function points at its row. A jump inside the
 * function points at a label, which the address of its target's line declares. A function that Rizin's analysis cut
 * ends with a note. Throws once the signal aborts, between 2 chunks of code. Refuses an address without a function.
 */
export async function disassembleFunction(
    module: NativeModule,
    session: number,
    rows: DisassemblyRows,
    signal: AbortSignal,
): Promise<Reply<Document>> {
    const disassembly = startDisassembly(module, session, rows, Infinity);
    if (!disassembly) {
        return failed(`Rizin doesn't find a function at 0x${rows.address.toString(16)}.`);
    }

    await disassembleMore(module, session, disassembly, rows, Infinity, signal);

    return ok(writeDocument(disassembly));
}

/**
 * Disassembles a function like `disassembleFunction`, a piece with each call. Returns the document of the pieces so
 * far, which is partial until the last piece. Keeps the function's disassembly under the key in `disassemblies`
 * between the calls, also after a call that the signal aborts, so the next call goes on from there. The first piece has
 * `pieceBytes` of code and each later piece twice the code of the piece before.
 */
export async function disassemblePiece(
    module: NativeModule,
    session: number,
    rows: DisassemblyRows,
    signal: AbortSignal,
    disassemblies: DocumentCache<Disassembly>,
    key: number,
    pieceBytes = firstPieceBytes,
): Promise<Reply<Document>> {
    const disassembly = disassemblies.get(rows.fileId, key) ?? startDisassembly(module, session, rows, pieceBytes);
    if (!disassembly) {
        return failed(`Rizin doesn't find a function at 0x${rows.address.toString(16)}.`);
    }

    // takes the disassembly out of the cache while its text grows, because the cache counts a text when it's set
    disassemblies.drop(rows.fileId, key);
    try {
        await disassembleMore(module, session, disassembly, rows, disassembly.nextPieceBytes, signal);
        disassembly.nextPieceBytes *= 2;
    } finally {
        if (!isDone(disassembly)) {
            disassemblies.set(rows.fileId, key, disassembly);
        }
    }

    return ok(writeDocument(disassembly));
}
