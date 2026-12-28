import { failed, ok, type Reply } from '#contract/reply';
import { UnluacError, type UnluacRichResult } from 'unluac-js';
import { readStartHex, toHex } from '../shared/magic';
import { writeNotShown } from '../shared/notes';
import { createYielder } from '../shared/yielding';
import { EntryLimitError, openZip, type Zip, ZipError } from '../shared/zip';
import { listCompiledFunctions, type ScriptFunction } from './document';
import manifest from './manifest.json' with { type: 'json' };
import { listSourceFunctions } from './syntax';
import type { loadUnluac } from './unluac';

/** A script of an open file, which is the whole file for bytecode outside an archive. */
export interface Script {
    name: string;
    /** The path of the script's folder in the archive, or an empty text for a script without a folder. */
    folder: string;
    /** The file's whole path in the archive, like `hump/timer.luac`, or the file's name outside an archive. */
    path: string;
    /** The size in bytes of the file or of the script's entry in the archive. */
    size: number;
    /** The plain source, or the decompiled text of bytecode. */
    text: string;
    /** The bytecode's format as unluac-js writes it, like `lua5.1` or `luajit`, or `null` for plain source. */
    dialect: UnluacRichResult['dialect'] | null;
    /** The source file's path from the debug information, or an empty text without one. */
    sourcePath: string;
    /** The functions with a name in the order of the text. */
    functions: ScriptFunction[];
    /** The count of the functions with an error in the text because Lua can't express their bytecode. */
    incompleteCount: number;
}

/** A file of an archive that isn't a script, like an image or a sound. */
export interface Resource {
    /** The file's whole path in the archive. */
    name: string;
    size: number;
}

/**
 * The scripts of a file and the other files of an archive with the text on the file's row, which counts the scripts and
 * functions with a problem.
 */
export interface LuaFile {
    scripts: Script[];
    resources: Resource[];
    note: string;
}

type LoadDecompiler = typeof loadUnluac;

// the length of the longest magic and of a zip file's first bytes
const magicSize = 4;
// the first bytes of a zip file with an entry
const zipStart = '504b0304';
/**
 * The most bytes that the scripts of a file have in all, because the decompiler needs about 110 MB of memory for each
 * MB of bytecode and took 80 seconds for 30 MB.
 */
export const maxScriptBytes = 16 * 1024 * 1024;

const sourceDecoder = new TextDecoder();

function isBytecode(startHex: string): boolean {
    return manifest.magics.some(magic => startHex.startsWith(magic));
}

/** Checks whether a file is a LÖVE game by the extension too because any other zip file starts with the same bytes. */
export async function isArchive(name: string, file: Blob): Promise<boolean> {
    return name.toLowerCase().endsWith('.love') && (await readStartHex(file, magicSize)) === zipStart;
}

/** Checks whether the engine reads a file, which is bytecode under any name or a LÖVE game. */
export async function claimsFile(name: string, file: Blob): Promise<boolean> {
    return isBytecode(await readStartHex(file, magicSize)) || isArchive(name, file);
}

// only reads a debug name that starts with `@` as a path because Lua puts `=` before any other label and uses the text
// of a script from a string as the script's name
function findSourcePath(debugName: string | null): string {
    return debugName?.startsWith('@') ? debugName.slice(1) : '';
}

function replaceExtension(fileName: string): string {
    return fileName.replace(/\.luac$/i, '.lua');
}

function isScriptEntry(path: string): boolean {
    return /\.luac?$/i.test(path);
}

// lists the paths of an archive's files without the entries of folders and without the files with a file's attributes
// that macOS adds below `__MACOSX/` when it zips a folder
function listFilePaths({ names }: Zip): string[] {
    return names.filter(name => !name.endsWith('/') && !name.startsWith('__MACOSX/')).sort();
}

async function decompileScript(bytes: Uint8Array, loadDecompiler: LoadDecompiler): Promise<Omit<Script, 'name' | 'folder' | 'path'>> {
    const decompile = await loadDecompiler();
    const { source: text, dialect, protos, failedProtos } = await decompile(bytes);
    const functions = listCompiledFunctions(text, protos);

    return {
        size: bytes.length,
        text,
        dialect,
        sourcePath: findSourcePath(protos[0].name),
        functions,
        incompleteCount: failedProtos.length,
    };
}

// decodes plain source without a byte order mark and with the line ends that a document needs
function readSource(bytes: Uint8Array): Omit<Script, 'name' | 'folder' | 'path'> {
    const source = sourceDecoder.decode(bytes).replace(/\r\n?/g, '\n');
    const text = source === '' || source.endsWith('\n') ? source : `${source}\n`;

    return { size: bytes.length, text, dialect: null, sourcePath: '', functions: listSourceFunctions(text), incompleteCount: 0 };
}

function writeIncomplete(scripts: Script[]): string {
    const count = scripts.reduce((sum, script) => sum + script.incompleteCount, 0);
    if (count === 0) {
        return '';
    }

    return count === 1 ? "1 function isn't complete" : `${count} functions aren't complete`;
}

/**
 * Decompiles a bytecode file. The script gets the name of the source file in the debug information, or the bytecode
 * file's name with `.lua` in place of `.luac` without one.
 */
export async function readBytecode(name: string, bytes: Uint8Array, loadDecompiler: LoadDecompiler): Promise<Reply<LuaFile>> {
    try {
        const script = await decompileScript(bytes, loadDecompiler);
        const scripts = [{ ...script, name: script.sourcePath.split(/[/\\]/).at(-1) || replaceExtension(name), folder: '', path: name }];

        return ok({ scripts, resources: [], note: writeIncomplete(scripts) });
    } catch (error) {
        // throws any other error because the decompiler's memory stays broken for the next file after a crash
        if (error instanceof UnluacError) {
            return failed(`The engine can't read ${name}: ${error.message}`);
        }

        throw error;
    }
}

/**
 * Reads the compiled and plain scripts of an archive in the order of their paths. Skips a script that the engine can't
 * read or that would put the scripts over `maxScriptBytes`, so 1 broken script doesn't hide the others, and counts the
 * skipped scripts in the note. Lists the archive's other files without reading them. Gives the worker's message loop a
 * turn between scripts and throws once the signal aborts.
 */
export async function readArchive(name: string, bytes: Uint8Array, loadDecompiler: LoadDecompiler, signal: AbortSignal): Promise<Reply<LuaFile>> {
    let zip: Zip;
    try {
        zip = openZip(bytes);
    } catch (error) {
        if (error instanceof ZipError) {
            return failed(`${name}: ${error.message}`);
        }

        throw error;
    }

    const paths = listFilePaths(zip);
    const yieldTurn = createYielder(signal);
    const scripts: Script[] = [];
    let firstError: Error | undefined;
    let scriptBytes = 0;
    let oversized = 0;
    let unreadable = 0;

    for (const entry of paths.filter(isScriptEntry)) {
        await yieldTurn();

        try {
            const entryBytes = (await zip.read(entry, maxScriptBytes - scriptBytes))!;
            const isCompiled = isBytecode(toHex(entryBytes.subarray(0, magicSize)));
            const script = isCompiled ? await decompileScript(entryBytes, loadDecompiler) : readSource(entryBytes);
            const nameStart = entry.lastIndexOf('/') + 1;
            scripts.push({
                ...script,
                name: replaceExtension(entry.slice(nameStart)),
                folder: entry.slice(0, Math.max(0, nameStart - 1)),
                path: entry,
            });
            scriptBytes += entryBytes.length;
        } catch (error) {
            // throws any other error like `readBytecode`
            if (!(error instanceof ZipError || error instanceof UnluacError)) {
                throw error;
            }

            firstError ??= error;
            if (error instanceof EntryLimitError) {
                oversized++;
            } else {
                unreadable++;
            }
        }
    }

    if (scripts.length === 0) {
        return failed(firstError ? `The engine can't read ${name}: ${firstError.message}` : `${name} doesn't have a Lua script.`);
    }

    const resources = paths.filter(path => !isScriptEntry(path)).map(path => ({ name: path, size: zip.readSize(path)! }));
    const limit = `over the limit of ${maxScriptBytes / 1024 / 1024} MB for all scripts`;
    const notShown = writeNotShown(
        [unreadable, "script that the engine can't read", "scripts that the engine can't read"],
        [oversized, `script ${limit}`, `scripts ${limit}`],
    );

    return ok({ scripts, resources, note: [notShown, writeIncomplete(scripts)].filter(note => note !== '').join('; ') });
}
