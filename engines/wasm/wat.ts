import { WasmDisassembler } from 'wasmparser/dist/esm/WasmDis.js';
import { BinaryReader } from 'wasmparser/dist/esm/WasmParser.js';
import { sectionIds } from './codes';
import { type ByteRange, createReader, type ModuleEntry, type ModuleSection, type WasmModule, writeLeb } from './module';
import { createNameResolver } from './names';
import { maxDataBytes } from './rows';

/** The parts of a module that the disassembler reads for 1 document. */
interface Excerpt {
    /** The parts before the content, with the types and counts that the disassembler needs to write the content. */
    context: Uint8Array<ArrayBuffer>[];
    /** The bytes that the document's lines come from. */
    content: Uint8Array<ArrayBuffer>;
}

// the bytes that a read gives the disassembler at a time, so a long disassembly gives the worker turns between them
const chunkBytes = 64 * 1024;
const moduleIndent = '  ';

function createDisassembler(module: WasmModule, skippedFunctions = 0): WasmDisassembler {
    const disassembler = new WasmDisassembler();
    disassembler.skipTypes = false;
    disassembler.nameResolver = createNameResolver(module, skippedFunctions);

    return disassembler;
}

/** Writes a whole module as WAT with the engine's names, which `wat2wasm` builds back into the module. */
export function writeModuleWat(bytes: Uint8Array<ArrayBuffer>, module: WasmModule): string {
    return createDisassembler(module).disassemble(createReader(bytes));
}

function writeFunctionSection(functions: ModuleEntry[]): Uint8Array<ArrayBuffer> {
    const types = [functions.length, ...functions.map(entry => entry.typeIndex!)].flatMap(writeLeb);

    return Uint8Array.from([sectionIds.function, ...writeLeb(types.length), ...types]);
}

// takes the parts of the module that the item's document needs, where a function's code section only has that function
function takeExcerpt(bytes: Uint8Array<ArrayBuffer>, { sections, entries }: WasmModule, item: ModuleSection | ModuleEntry): Excerpt {
    const header = bytes.subarray(0, 8);
    const take = ({ start, end }: ByteRange) => bytes.subarray(start, end);
    const isSection = 'title' in item;
    const contextIds = [sectionIds.type, sectionIds.import].filter(id => !isSection || id < item.id);
    const context = [header, ...contextIds.flatMap(id => sections.filter(section => section.id === id).map(take))];

    if (isSection) {
        if (item.id === sectionIds.function) {
            context.push(writeFunctionSection(entries.function.filter(entry => entry.imported === undefined)));
        }

        return { context, content: take(item) };
    }

    if (!item.body) {
        throw new Error("The module's code leaves out this function.");
    }

    const content = take(item.body);
    const codeStart = Uint8Array.from([sectionIds.code, ...writeLeb(content.length + 1), 1]);

    return { context: [...context, writeFunctionSection([item]), codeStart], content };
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

/**
 * Writes the document of a function or of a section, which starts with a comment with the section's title. Awaits
 * `yieldTurn` after each chunk, which throws once the call is canceled.
 */
export async function writeWat(
    bytes: Uint8Array<ArrayBuffer>,
    module: WasmModule,
    item: ModuleSection | ModuleEntry,
    yieldTurn: () => Promise<void>,
): Promise<string> {
    const { context, content } = takeExcerpt(bytes, module, item);
    const importedFunctions = module.imports.filter(entry => entry.space === 'function').length;
    const disassembler = createDisassembler(module, 'title' in item ? 0 : item.index - importedFunctions);
    // writes the types only for the Types section, because writing a module's types can take longer than a function
    disassembler.skipTypes = !('title' in item && item.id === sectionIds.type);

    const reader = new BinaryReader();
    for (const part of context) {
        reader.setData(part.buffer, part.byteOffset, part.byteOffset + part.length, false);
        disassembler.disassembleChunk(reader);
    }
    // drops the context's lines
    disassembler.getResult();

    const contentEnd = content.byteOffset + content.length;
    let text = 'title' in item ? `;; ${item.title}\n` : '';
    let position = content.byteOffset;
    let end = position;
    let isDone = false;
    while (!isDone) {
        if (end === contentEnd) {
            throw new Error("The module's code ends inside an operator.");
        }

        end = Math.min(end + chunkBytes, contentEnd);
        reader.setData(content.buffer, position, end, end === contentEnd);
        isDone = disassembler.disassembleChunk(reader);
        position = reader.position;

        const { lines } = disassembler.getResult();
        // leaves out the last line, which closes the module
        text += joinLines(isDone ? lines.slice(0, -1) : lines);

        await yieldTurn();
    }

    return text;
}
