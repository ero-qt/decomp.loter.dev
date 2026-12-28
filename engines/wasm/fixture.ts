import type { Fixture } from '#contract/conformance';
import manifest from './manifest.json' with { type: 'json' };
import { readFixture, writeModule } from './testing';

const memorySection: [number, number[]] = [5, [1, 0x00, 1]];
// 1 active data segment at offset 0 of memory 0 with 5,000 bytes
const bigDataSection: [number, number[]] = [11, [1, 0x00, 0x41, 0x00, 0x0b, 0x88, 0x27, ...new Array<number>(5000).fill(0x61)]];

/** The fixture of `shapes.wasm`, a module whose functions call each other and an import. */
export const fixture = {
    manifest,
    file: await readFixture('shapes.wasm'),
    // a module's magic and version followed by text, which isn't a section
    broken: new File([Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00), 'not a section'], 'broken.wasm'),
    // the start of an ELF file, which the native engine reads
    foreign: new File(['\x7fELF\x02\x01\x01'], 'tool.so'),
    symbol: 'Functions.area',
    string: 'héllo ✓',
    cutString: 'a long note that the engine cuts, ',
    // the magic and the version word of a component, whose version and layer replace a module's version 1
    unsupported: { file: new File([Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00)], 'app.wasm'), text: 'is a WebAssembly component' },
    limited: { file: new File([writeModule([memorySection, bigDataSection])], 'big-data.wasm'), note: 'after 4,096 bytes' },
} satisfies Fixture;
