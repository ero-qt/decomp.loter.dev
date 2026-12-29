import { failed, ok, type Reply } from '#contract/reply';
import type { UnluacRichResult } from 'unluac-js';
import { readStartHex, toHex } from '../shared/magic';
import { writeNotShown } from '../shared/notes';
import type { PartOutcome } from '../shared/part-worker';
import { createYielder } from '../shared/yielding';
import { EntryLimitError, openZip, type Zip, ZipError } from '../shared/zip';
import type { Decompiled } from './decompiler';
import type { ScriptFunction } from './document';
import manifest from './manifest.json' with { type: 'json' };
import { listSourceFunctions } from './syntax';

/** A script of an open file, which is the whole file for bytecode outside an archive. */
export interface Script {
    name: string;
    /** The path of the script's folder in the archive, or an empty text for a script without a folder. */
    folder: string;
    /** The file's whole path in the archive, like `hump/timer.luac`, or the file's name outside an archive. */
    path: string;
    /** The size in bytes of the file or of the script's entry in the archive, or 0 for an entry that can't be read. */
    size: number;
    /** The plain source, the decompiled text of bytecode or a comment with the reason for the missing code. */
    text: string;
    /** The bytecode's format as unluac-js writes it, like `lua5.1`, or `null` for plain source or missing code. */
    dialect: UnluacRichResult['dialect'] | null;
    /** The source file's path from the debug information, or an empty text without one. */
    sourcePath: string;
    /** The functions with a name in the order of the text. */
    functions: ScriptFunction[];
    /** The count of the functions with an error in the text because Lua can't express their bytecode. */
    incompleteCount: number;
    /** The reason for missing code, like `The decompiler crashed on player.lua.`, or `null` for a script with code. */
    missingReason: string | null;
    /** Whether the code is only missing until the decompiler finishes the script. */
    isWaiting: boolean;
    /**
     * The bytecode of an archive's script that the decompiler didn't read yet, also after the decompiler didn't load,
     * or `null` for any other script.
     */
    bytecode: Uint8Array | null;
}

/** A file of an archive that isn't a script, like an image or a sound. */
export interface Resource {
    /** The file's whole path in the archive. */
    name: string;
    size: number;
}

/** The scripts of a file and the other files of an archive. */
export interface LuaFile {
    scripts: Script[];
    resources: Resource[];
    /** The count of the scripts that the engine leaves out because of `maxScriptBytes`. */
    oversized: number;
}

/** The parts of a script that don't depend on the script's place in the file. */
type ScriptContent = Omit<Script, 'name' | 'folder' | 'path'>;

// the length of the longest magic and of a zip file's first bytes
const magicSize = 4;
// the first bytes of a zip file with an entry
const zipStart = '504b0304';
/**
 * The most bytes that the scripts of a file have in all, because the decompiler needs about 110 MB of memory for each
 * MB of bytecode and took 80 seconds for 30 MB.
 */
export const maxScriptBytes = 16 * 1024 * 1024;
const decompileLimitMinutes = 2;
/** The time that the decompiler may take for 1 script. */
export const decompileLimitMs = decompileLimitMinutes * 60 * 1000;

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

function writeStopReason(stopped: 'crash' | 'timeLimit', name: string): string {
    return stopped === 'crash'
        ? `The decompiler crashed on ${name}.`
        : `The decompiler didn't finish ${name} within ${decompileLimitMinutes} minutes.`;
}

// decodes plain source without a byte order mark and with the line ends that a document needs
function readSource(bytes: Uint8Array): ScriptContent {
    const source = sourceDecoder.decode(bytes).replace(/\r\n?/g, '\n');
    const text = source === '' || source.endsWith('\n') ? source : `${source}\n`;

    return {
        size: bytes.length,
        text,
        dialect: null,
        sourcePath: '',
        functions: listSourceFunctions(text),
        incompleteCount: 0,
        missingReason: null,
        isWaiting: false,
        bytecode: null,
    };
}

// writes the reason into a comment on 1 line because the text of a script without its code is then still a Lua script
function createMissingScript(size: number, missingReason: string): ScriptContent {
    const text = `-- ${missingReason.replace(/[\r\n]+/g, ' ')}\n`;

    return { size, text, dialect: null, sourcePath: '', functions: [], incompleteCount: 0, missingReason, isWaiting: false, bytecode: null };
}

/** Returns the content of an archive's script until the decompiler finishes it, with a comment in place of its code. */
export function createWaitingScript(name: string, bytecode: Uint8Array): ScriptContent {
    return { ...createMissingScript(bytecode.length, `${name} is still being decompiled…`), isWaiting: true, bytecode };
}

/** Returns an archive's script with its code from the decompiler, or with the reason in place of the code. */
export function finishScript(script: Script, outcome: PartOutcome<Decompiled>): Script {
    const { name, size } = script;
    if ('stopped' in outcome) {
        return { ...script, ...createMissingScript(size, writeStopReason(outcome.stopped, name)) };
    }
    if ('unreadable' in outcome.result) {
        return { ...script, ...createMissingScript(size, `The decompiler can't read ${name}: ${outcome.result.unreadable}`) };
    }

    return { ...script, ...outcome.result.script, missingReason: null, isWaiting: false, bytecode: null };
}

/** Returns an archive's script with the reason why the decompiler didn't load, which keeps the bytecode for later. */
export function failScript(script: Script, reason: string): Script {
    return { ...script, ...createMissingScript(script.size, reason), bytecode: script.bytecode };
}

// returns an empty text for a count of 0
function writeCount(count: number, one: string, many: string): string {
    if (count === 0) {
        return '';
    }

    return count === 1 ? one : many;
}

/**
 * Writes the note of a file, which counts the scripts that wait for the decompiler, then the scripts and functions with
 * a problem.
 */
export function writeNote({ scripts, oversized }: LuaFile): string {
    const waiting = scripts.filter(({ isWaiting }) => isWaiting).length;
    const missing = scripts.filter(({ missingReason }) => missingReason !== null).length - waiting;
    const incomplete = scripts.reduce((sum, script) => sum + script.incompleteCount, 0);
    const limit = `over the limit of ${maxScriptBytes / 1024 / 1024} MB for all scripts`;
    const notes = [
        writeCount(waiting, 'decompiling 1 script…', `decompiling ${waiting} scripts…`),
        writeNotShown([oversized, `script ${limit}`, `scripts ${limit}`]),
        writeCount(missing, "1 script isn't decompiled", `${missing} scripts aren't decompiled`),
        writeCount(incomplete, "1 function isn't complete", `${incomplete} functions aren't complete`),
    ];

    return notes.filter(note => note !== '').join('; ');
}

/**
 * Reads a bytecode file from what the decompiler made of it. The script gets the name of the source file in the debug
 * information, or the bytecode file's name with `.lua` in place of `.luac` without one.
 */
export function readBytecode(name: string, size: number, outcome: PartOutcome<Decompiled>): Reply<LuaFile> {
    if ('stopped' in outcome) {
        return failed(writeStopReason(outcome.stopped, name));
    }
    if ('unreadable' in outcome.result) {
        return failed(`The engine can't read ${name}: ${outcome.result.unreadable}`);
    }

    const { script } = outcome.result;
    const scriptName = script.sourcePath.split(/[/\\]/).at(-1) || replaceExtension(name);
    const place = { name: scriptName, folder: '', path: name };

    return ok({ scripts: [{ ...script, ...place, size, missingReason: null, isWaiting: false, bytecode: null }], resources: [], oversized: 0 });
}

/**
 * Reads the scripts of an archive in the order of their paths, where a compiled script waits for the decompiler. Writes
 * the reason in place of the code of a script that the zip reader can't read and skips a script that would put the
 * scripts over `maxScriptBytes`, so 1 script doesn't hide the others. Lists the other files without reading them. Gives
 * the worker's message loop a turn between scripts and throws once the signal aborts.
 */
export async function readArchive(name: string, bytes: Uint8Array, signal: AbortSignal): Promise<Reply<LuaFile>> {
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
    let limitError: EntryLimitError | undefined;
    let scriptBytes = 0;
    let oversized = 0;

    for (const path of paths.filter(isScriptEntry)) {
        await yieldTurn();

        const nameStart = path.lastIndexOf('/') + 1;
        const place = { name: replaceExtension(path.slice(nameStart)), folder: path.slice(0, Math.max(0, nameStart - 1)), path };

        try {
            const entryBytes = (await zip.read(path, maxScriptBytes - scriptBytes))!;
            const isCompiled = isBytecode(toHex(entryBytes.subarray(0, magicSize)));
            scriptBytes += entryBytes.length;
            scripts.push({ ...place, ...(isCompiled ? createWaitingScript(place.name, entryBytes) : readSource(entryBytes)) });
        } catch (error) {
            if (error instanceof EntryLimitError) {
                limitError ??= error;
                oversized++;
            } else if (error instanceof ZipError) {
                // takes 0 as the size because a damaged entry's size can be any number
                scripts.push({ ...place, ...createMissingScript(0, `The decompiler can't read ${place.name}: ${error.message}`) });
            } else {
                throw error;
            }
        }
    }

    if (scripts.length === 0) {
        return failed(limitError ? `The engine can't read ${name}: ${limitError.message}` : `${name} doesn't have a Lua script.`);
    }

    await yieldTurn();

    const resources = paths.filter(path => !isScriptEntry(path)).map(path => ({ name: path, size: zip.readSize(path)! }));

    return ok({ scripts, resources, oversized });
}
