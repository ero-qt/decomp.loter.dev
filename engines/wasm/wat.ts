import { WasmDisassembler } from 'wasmparser/dist/esm/WasmDis.js';
import { BinaryReader } from 'wasmparser/dist/esm/WasmParser.js';
import { sectionIds } from './codes';
import { writeDefinition } from './describe';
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

// the bytes that the disassembler gets at a time, so the worker has turns between them
const chunkBytes = 64 * 1024;
// the most characters of a document, because a damaged module can make it hundreds of MB long
const maxTextLength = 10 * 1024 * 1024;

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

// takes the parts of the module that the item's document needs, where a function's code section only has that function
function takeExcerpt(bytes: Uint8Array<ArrayBuffer>, { sections }: WasmModule, item: ModuleSection | ModuleEntry): Excerpt {
    const header = bytes.subarray(0, 8);
    const take = ({ start, end }: ByteRange) => bytes.subarray(start, end);
    const isSection = 'title' in item;
    const contextIds = [sectionIds.type, sectionIds.import].filter(id => !isSection || id < item.id);
    const context = [header, ...contextIds.flatMap(id => sections.filter(section => section.id === id).map(take))];

    if (isSection) {
        return { context, content: take(item) };
    }

    if (!item.body) {
        throw new Error("The module's code leaves out this function.");
    }

    const content = take(item.body);
    const type = writeLeb(item.typeIndex!);
    const functionSection = Uint8Array.from([sectionIds.function, type.length + 1, 1, ...type]);
    const codeStart = Uint8Array.from([sectionIds.code, ...writeLeb(content.length + 1), 1]);

    return { context: [...context, functionSection, codeStart], content };
}

// joins the disassembler's lines with a tab for each 2 spaces except the first 2, which are the module's indent
function joinLines(lines: string[]): string {
    return lines.map(line => `${line.replace(/^(?: {2})+/, spaces => '\t'.repeat(spaces.length / 2 - 1))}\n`).join('');
}

// cuts a document at the last line end within the limit
function cutText(text: string, maxLength: number, item: 'section' | 'function'): string {
    return `${text.slice(0, text.lastIndexOf('\n', maxLength - 1) + 1)};; the rest of the ${item} isn't shown\n`;
}

// makes the disassembler write only the first `maxDataBytes` bytes of a data segment and the number of the bytes that
// it leaves out
function cutSegments(disassembler: WasmDisassembler) {
    const printString = disassembler['printString'].bind(disassembler);
    const newLine = disassembler['newLine'].bind(disassembler);
    let cutBytes = 0;
    disassembler['printString'] = (bytes: Uint8Array) => {
        cutBytes = Math.max(0, bytes.length - maxDataBytes);
        printString(bytes.subarray(0, maxDataBytes));
    };
    disassembler['newLine'] = () => {
        if (cutBytes > 0) {
            disassembler['appendBuffer'](` ;; ${cutBytes.toLocaleString('en-US')} more bytes`);
            cutBytes = 0;
        }

        newLine();
    };
}

async function listFunctions(module: WasmModule, title: string, yieldTurn: () => Promise<void>, maxLength: number): Promise<string> {
    let text = title;
    for (const entry of module.entries.function.filter(entry => entry.imported === undefined)) {
        text += `${writeDefinition(module, entry)}\n`;
        if (text.length > maxLength) {
            return cutText(text, maxLength, 'section');
        }

        await yieldTurn();
    }

    return text;
}

/**
 * Writes the document of a function or of a section, which starts with a comment with the section's title. The Functions
 * section's document only lists the functions' definitions. A document stops at the last line end within `maxLength`
 * characters. Awaits `yieldTurn` after each chunk or listed function, which throws once the call is
 * canceled.
 */
export async function writeWat(
    bytes: Uint8Array<ArrayBuffer>,
    module: WasmModule,
    item: ModuleSection | ModuleEntry,
    yieldTurn: () => Promise<void>,
    maxLength = maxTextLength,
): Promise<string> {
    const isSection = 'title' in item;
    let text = isSection ? `;; ${item.title}\n` : '';
    if (isSection && item.id === sectionIds.function) {
        return listFunctions(module, text, yieldTurn, maxLength);
    }

    const { context, content } = takeExcerpt(bytes, module, item);
    const importedFunctions = module.imports.filter(entry => entry.space === 'function').length;
    const disassembler = createDisassembler(module, isSection ? 0 : item.index - importedFunctions);
    // writes the types only for the Types section, because writing a module's types can take longer than a function
    disassembler.skipTypes = !(isSection && item.id === sectionIds.type);

    if (isSection && item.id === sectionIds.data) {
        cutSegments(disassembler);
    }

    // throws inside a chunk once the text is long enough, because a chunk can use a long name thousands of times or
    // declare millions of locals. Leaves room for the indents.
    let charactersLeft = 2 * maxLength;
    let isWriting = false;
    const append = disassembler['appendBuffer'].bind(disassembler);
    disassembler['appendBuffer'] = (piece: string) => {
        if (!isWriting) {
            return;
        }

        charactersLeft -= piece.length;
        if (charactersLeft < 0) {
            throw new Error('The text is longer than the limit.');
        }

        append(piece);
    };

    const reader = new BinaryReader();
    for (const part of context) {
        reader.setData(part.buffer, part.byteOffset, part.byteOffset + part.length, false);
        disassembler.disassembleChunk(reader);
    }
    // drops the context's lines, which don't have any text
    disassembler.getResult();
    isWriting = true;

    const contentEnd = content.byteOffset + content.length;
    let position = content.byteOffset;
    let end = position;
    let isDone = false;
    while (!isDone) {
        if (end === contentEnd) {
            throw new Error("The module's code ends inside an operator.");
        }

        end = Math.min(end + chunkBytes, contentEnd);
        reader.setData(content.buffer, position, end, end === contentEnd);
        try {
            isDone = disassembler.disassembleChunk(reader);
        } catch (error) {
            if (charactersLeft >= 0) {
                throw error;
            }
        }
        position = reader.position;

        // takes all lines at the limit, because `getResult` leaves out the lines after a block that isn't closed yet
        const lines = charactersLeft < 0 ? disassembler['_lines'] : disassembler.getResult().lines;
        // leaves out the last line, which closes the module
        text += joinLines(isDone ? lines.slice(0, -1) : lines);
        if (charactersLeft < 0 || text.length > maxLength) {
            return cutText(text, maxLength, isSection ? 'section' : 'function');
        }

        await yieldTurn();
    }

    return text;
}
