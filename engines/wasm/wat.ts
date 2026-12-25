import { NameSectionReader, WasmDisassembler } from 'wasmparser/dist/esm/WasmDis.js';
import { BinaryReader } from 'wasmparser/dist/esm/WasmParser.js';

function createReader(bytes: Uint8Array<ArrayBuffer>): BinaryReader {
    const reader = new BinaryReader();
    reader.setData(bytes.buffer, bytes.byteOffset, bytes.length);

    return reader;
}

/** Writes a module as WAT with the names of its name section and with its types, so `wat2wasm` builds it back. */
export function writeModuleWat(bytes: Uint8Array<ArrayBuffer>): string {
    const names = new NameSectionReader();
    names.read(createReader(bytes));

    const disassembler = new WasmDisassembler();
    disassembler.skipTypes = false;
    if (names.hasValidNames()) {
        disassembler.nameResolver = names.getNameResolver();
    }

    return disassembler.disassemble(createReader(bytes));
}
