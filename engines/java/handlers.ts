import { ok } from '#contract/reply';
import type { EngineHandlers } from '#contract/serve';
import { createEngine } from '../shared/engine';
import { loadOnce, loadPart } from '../shared/loading';
import { toHex } from '../shared/magic';
import { createRefusals } from '../shared/refusals';
import { findClassEntry } from '../shared/zip';
import { type JavaSettings, writeJava } from './decompile';
import { describeOutside, describeRow, resolveOutside } from './describe';
import { type JavaFile, readFile } from './files';
import manifest from './manifest.json' with { type: 'json' };
import { findUsers, listRowKeys, readOutsideKey } from './references';
import { type JavaRows, listRows } from './rows';
import { listStrings } from './strings';

/** An open file with its rows. */
export type OpenFile = JavaFile & JavaRows;

// the first 4 bytes of a zip file's local header, end record and spanned archive
const zipStarts = ['504b0304', '504b0506', '504b0708'];
const classStart = 'cafebabe';
// the major version of Java 1.1, the oldest class file format
const oldestMajorVersion = 45;
const classHeaderSize = 10;
// the largest file that the engine opens, because the engine reads the whole file into memory and a large WAR's classes
// take a few times its size there
const maxFileBytes = 512 * 1024 * 1024;

// imports the bytecode writer with the disassembler on the first bytecode read because listing a file and its Java
// don't need them, and imports them again after a failed import because the connection can come back
const loadBytecode = loadOnce(() => loadPart(() => import('./bytecode'), 'its disassembler', 'Java'));

const refusals = createRefusals('Java');

const { hideEmptySuper, lineLength } = manifest.settings.properties;
const defaultSettings: JavaSettings = { hideEmptySuper: hideEmptySuper.default, lineLength: lineLength.default };

// checks the major version because a fat Mach-O file starts like a class file but has a small count of architectures
// where a class file has its major version
function claimsClass(file: Blob, start: Uint8Array): boolean {
    const major = start.length >= 8 ? new DataView(start.buffer, start.byteOffset).getUint16(6) : 0;

    return file.size >= classHeaderSize && major >= oldestMajorVersion;
}

/** Returns the Java engine's handlers, which keep the open files in memory. */
export function createJavaHandlers(): EngineHandlers {
    const files = new Map<number, OpenFile>();
    let settings = defaultSettings;

    return createEngine({
        refusals,
        views: manifest.views,
        files,
        async claims(name, file) {
            const start = await file.slice(0, 8).bytes();
            const magic = toHex(start.subarray(0, 4));
            if (magic === classStart) {
                return claimsClass(file, start);
            }
            if (/\.[jw]ar$/i.test(name)) {
                return zipStarts.includes(magic) || (await findClassEntry(file));
            }

            return magic === zipStarts[0] && (await findClassEntry(file));
        },
        // reads the whole file because a JAR read in parts takes seconds for a few thousand classes
        async open(_, name, file, signal) {
            if (file.size > maxFileBytes) {
                return refusals.largeFile(name, maxFileBytes);
            }

            try {
                const read = await readFile(name, await file.bytes(), signal);

                return read.error === undefined ? ok({ ...read.value, ...listRows(read.value) }) : read;
            } catch (error) {
                if (error instanceof RangeError) {
                    return refusals.outOfMemory(name);
                }

                throw error;
            }
        },
        configure(values) {
            settings = { ...settings, ...values };

            return ok(undefined);
        },
        async read({ fileId, file, row: { key } }, view, signal) {
            if (view !== 'bytecode') {
                return writeJava(files, fileId, file.rowKeys[key], settings, signal);
            }

            const { writeBytecode } = await loadBytecode();

            return writeBytecode(files, fileId, file.rowKeys[key], signal);
        },
        describeRow: ({ file, row }) => describeRow(file, row.key),
        findUsers: ({ file, row }, signal) => findUsers(files, listRowKeys(file, row.key), signal),
        describeOutside,
        resolveOutside: key => resolveOutside(files, key),
        findOutsideUsers: (key, signal) => findUsers(files, readOutsideKey(files, key), signal),
        listStrings,
    });
}
