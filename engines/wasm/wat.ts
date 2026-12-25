import { WasmDisassembler } from 'wasmparser/dist/esm/WasmDis.js';
import { BinaryReader } from 'wasmparser/dist/esm/WasmParser.js';
import { type ByteRange, createReader, type ModuleSection, type WasmModule } from './module';
import { createNameResolver } from './names';

/** Lines of a module's WAT with the byte offset in the module that each line comes from. */
export interface WatLines {
    lines: string[];
    offsets: number[];
}

// the bytes that a read gives the disassembler at a time, so a long disassembly gives the worker turns between them
const chunkBytes = 64 * 1024;
// the most bytes of a data segment that a document shows, because a segment can have megabytes
const maxDataBytes = 4096;
const moduleIndent = '  ';

function createDisassembler(module: WasmModule): WasmDisassembler {
    const disassembler = new WasmDisassembler();
    disassembler.skipTypes = false;
    disassembler.addOffsets = true;
    disassembler.nameResolver = createNameResolver(module);

    return disassembler;
}

/** Writes a whole module as WAT with the engine's names, which `wat2wasm` builds back into the module. */
export function writeModuleWat(bytes: Uint8Array<ArrayBuffer>, module: WasmModule): string {
    return createDisassembler(module).disassemble(createReader(bytes));
}

/**
 * Disassembles a module in chunks and keeps the lines whose offset `keep` takes. Awaits `yieldTurn` after each chunk,
 * which throws once the call is canceled.
 */
export async function disassembleLines(
    bytes: Uint8Array<ArrayBuffer>,
    module: WasmModule,
    keep: (offset: number) => boolean,
    yieldTurn: () => Promise<void>,
): Promise<WatLines> {
    const disassembler = createDisassembler(module);
    const reader = new BinaryReader();
    const kept: WatLines = { lines: [], offsets: [] };

    let position = bytes.byteOffset;
    for (let end = 0, isDone = false; !isDone; position = reader.position) {
        end = Math.min(end + chunkBytes, bytes.length);
        reader.setData(bytes.buffer, position, bytes.byteOffset + end, end === bytes.length);
        isDone = disassembler.disassembleChunk(reader);

        const { lines, offsets = [] } = disassembler.getResult();
        lines.forEach((line, index) => {
            if (keep(offsets[index])) {
                kept.lines.push(line);
                kept.offsets.push(offsets[index]);
            }
        });

        await yieldTurn();
    }

    return kept;
}

// finds the first line whose offset is at or after the offset, in offsets in ascending order
function findFirstLine(offsets: number[], offset: number): number {
    let low = 0;
    let high = offsets.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (offsets[middle] < offset) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }

    return low;
}

/** Returns the lines whose offsets are inside the range. */
export function sliceLines({ lines, offsets }: WatLines, { start, end }: ByteRange): string[] {
    return lines.slice(findFirstLine(offsets, start), findFirstLine(offsets, end));
}

// counts the bytes of a data segment's string from the index to its closing quote, where an escape like `\c3` is 1
// byte, like the disassembler writes a byte outside printable ASCII
function countDataBytes(line: string, start: number): number {
    let bytes = 0;
    for (let index = start; index < line.length && line[index] !== '"'; index += line[index] === '\\' ? 3 : 1) {
        bytes++;
    }

    return bytes;
}

/** Cuts the string of a data segment's line after `maxDataBytes` bytes and notes how many bytes it leaves out. */
export function cutDataLine(line: string): string {
    const stringStart = line.indexOf('"');
    if (!line.startsWith('(data') || stringStart < 0) {
        return line;
    }

    let index = stringStart + 1;
    for (let bytes = 0; bytes < maxDataBytes && index < line.length && line[index] !== '"'; bytes++) {
        index += line[index] === '\\' ? 3 : 1;
    }

    const rest = countDataBytes(line, index);

    return rest === 0 ? line : `${line.slice(0, index)}") ;; ${rest.toLocaleString('en-US')} more bytes`;
}

function joinLines(lines: string[]): string {
    return lines.map(line => `${cutDataLine(line.startsWith(moduleIndent) ? line.slice(moduleIndent.length) : line)}\n`).join('');
}

/** Writes a function's document from the lines of its body's range. */
export function writeFunctionText(lines: WatLines, range: ByteRange): string {
    return joinLines(sliceLines(lines, range));
}

/** Writes a section's document as a comment with the section's title and the lines of the section's range. */
export function writeSectionText(lines: WatLines, section: ModuleSection): string {
    return `;; ${section.title}\n${joinLines(sliceLines(lines, section))}`;
}
