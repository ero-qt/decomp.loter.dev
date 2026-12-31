import { type Document, formatTarget, readTokens, type Token } from '#contract/document';
import type { Engine } from '#contract/engine';
import type { Row } from '#contract/rows';
import { hasModifier } from '#contract/symbols';
import { beforeAll } from 'bun:test';
import { pathToFileURL } from 'node:url';
import { readReply } from '../shared/dotnet/replies';
import { useEngine } from '../shared/testing';
import { frameworkFolder, publishEngine } from './build';
import { createGameMakerHandlers } from './handlers';
import manifest from './manifest.json' with { type: 'json' };
import { type GameListing, listRows, type OpenGame } from './rows';
import { type GameMakerExports, type GameMakerRuntime, loadRuntime } from './runtime';

/** The options that a test connects the engine with. */
const connectOptions = { timeLimitMs: 120000, cancelLimitMs: 10000 };

let runtimeLoad: Promise<GameMakerRuntime> | undefined;

async function publishAndLoad(): Promise<GameMakerRuntime> {
    await publishEngine();

    return loadRuntime(pathToFileURL(`${frameworkFolder}/dotnet.js`).href);
}

/** Publishes the engine when its stamp is stale and loads the published runtime, once in a process. */
export function loadTestRuntime(): Promise<GameMakerRuntime> {
    runtimeLoad ??= publishAndLoad();

    return runtimeLoad;
}

/**
 * Serves the GameMaker engine in an in-thread worker during each test of a file and returns the function that connects
 * a test.
 */
export function useGameMakerEngine(): () => Engine {
    // publishes before the file's first test because a publish on a fresh checkout takes longer than a test's 5 seconds
    beforeAll(loadTestRuntime, connectOptions.timeLimitMs);

    return useEngine(() => createGameMakerHandlers(loadTestRuntime), connectOptions);
}

/** Reads the listing of an open game from the exports. */
export function readListing(exports: GameMakerExports, fileId: number): GameListing {
    return readReply<GameListing>(exports.List(fileId)).value!;
}

/** Decompiles each code entry of an open game that decompiles on its own, by the entry's name. */
export function decompileAll(exports: GameMakerExports, fileId: number): Record<string, string> {
    const { entries } = readListing(exports, fileId);
    const texts = entries.flatMap(({ name, canDecompile }, index) => {
        return canDecompile ? [[name, readReply<string>(exports.Read(fileId, index)).value!]] : [];
    });

    return Object.fromEntries(texts);
}

/** Finds the item that the list in a chunk of a game, like `CODE`, points to with the pointer at the index. */
export function findItem(bytes: Uint8Array, chunkName: string, index: number): { view: DataView; pointer: number; item: number } {
    const view = new DataView(bytes.buffer);
    const pointer = Buffer.from(bytes).indexOf(chunkName) + 12 + index * 4;

    return { view, pointer, item: view.getUint32(pointer, true) };
}

/** Returns the bytes of a game whose first code entry starts with an instruction that doesn't exist. */
export async function breakFirstCode(file: File): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = await file.bytes();
    const { view, item } = findItem(bytes, 'CODE', 0);

    // replaces the opcode of the first instruction, which the entry points to from its fourth field
    bytes[item + 12 + view.getInt32(item + 12, true) + 3] = 0xff;

    return bytes;
}

/**
 * Returns a Studio 1 game whose timeline moment leaves the result of its call and a number on the stack, which the
 * decompiler warns about.
 */
export async function leaveData(file: File): Promise<File> {
    const bytes = await file.bytes();
    const { view, item } = findItem(bytes, 'CODE', 4);
    const end = item + 12 + view.getInt32(item + 12, true) + view.getInt32(item + 4, true);

    // replaces the last instruction, which drops the result of the call, with an instruction that pushes the number 1
    view.setUint32(end - 4, 0x840f0001, true);

    return new File([bytes], file.name);
}

/** The properties of the engine's settings. */
export const settings = manifest.settings.properties;

/** The names of the engine's settings. */
export const settingNames = Object.keys(settings) as (keyof typeof settings)[];

/** Writes a file with the chunks of a game, whose `FORM` has the size of the chunks unless the test passes another. */
export function writeChunks(name: string, chunks: [name: string, body: Uint8Array | number[]][], size?: number): File {
    const parts = chunks.flatMap(([chunkName, body]) => [chunkName, new Uint32Array([body.length]), new Uint8Array(body)]);
    const length = new Blob(parts).size;

    return new File(['FORM', new Uint32Array([size ?? length]), ...parts], name);
}

/** The listing of a game without code and resources. */
export const emptyListing: GameListing = {
    displayName: null,
    version: '2.3.0.0',
    bytecodeVersion: 17,
    isNative: false,
    entries: [],
    objects: [],
    rooms: [],
    scripts: [],
    globalScripts: [],
    timelines: [],
    variables: [],
    resources: {
        sprites: [],
        backgrounds: [],
        sounds: [],
        fonts: [],
        paths: [],
        shaders: [],
        sequences: [],
        animationCurves: [],
        particleSystems: [],
        extensions: [],
    },
};

const eventTypes = { Create: 0, Destroy: 1, Step: 3 };

/** The code of a test's game, with the names of the functions that each script or event declares. */
export interface GameCode {
    /** The scripts of a game before GameMaker Studio 2.3, each of which is 1 function. */
    oldScripts?: string[];
    /** Script file -> its functions, where `describe Button` is a function inside `Button`. */
    scripts?: Record<string, string[]>;
    /** Object -> its events -> the event's functions. */
    objects?: Record<string, Partial<Record<keyof typeof eventTypes, string[]>>>;
    /** Global variable -> the code entries and the functions that set it, like `gml_Object_obj_player_Step_0`. */
    variables?: Record<string, string[]>;
    sprites?: string[];
    extensions?: string[];
}

/** Makes an open game whose GML the test writes itself. */
export function createGame({ oldScripts = [], scripts = {}, objects = {}, variables = {}, sprites = [], extensions = [] }: GameCode): OpenGame {
    const entries: GameListing['entries'] = [];

    function addEntry(name: string, functions: string[]): number {
        const parent = entries.push({ name, parent: null, canDecompile: true }) - 1;
        for (const functionName of functions) {
            const isGlobal = name.startsWith('gml_GlobalScript_') && !functionName.includes(' ');
            const suffix = isGlobal ? '' : `_${name}`;
            entries.push({ name: `gml_Script_${functionName.replace(' ', '_')}${suffix}`, parent, canDecompile: false });
        }

        return parent;
    }

    // lists the code entry with the name and the entry that declares it as a function
    function listAround(name: string): number[] {
        const index = entries.findIndex(entry => entry.name === name);
        const { parent } = entries[index];

        return parent === null ? [index] : [index, parent];
    }

    const listing: GameListing = {
        ...emptyListing,
        entries,
        scripts: oldScripts.map(name => ({ name, code: addEntry(`gml_Script_${name}`, []) })),
        globalScripts: Object.entries(scripts).map(([name, functions]) => addEntry(`gml_GlobalScript_${name}`, functions)),
        objects: Object.entries(objects).map(([name, events]) => ({
            name,
            events: Object.entries(events).map(([event, functions]) => {
                const type = eventTypes[event as keyof typeof eventTypes];

                return { type, subtype: 0, code: addEntry(`gml_Object_${name}_${event}_0`, functions) };
            }),
        })),
        resources: { ...emptyListing.resources, sprites: sprites.map(name => ({ name, width: 1, height: 1, frames: 1 })), extensions },
    };
    listing.variables = Object.entries(variables).map(([name, setters]) => ({ name, setterCount: setters.length, codes: listAround(setters[0]) }));

    return { name: 'data.win', note: '', hasEscapes: true, ...listRows(listing) };
}

/** Finds the row whose path ends with the names, like `obj_enemy Create take_hit` or only `take_hit`. */
export function findPath(rows: Row[], path: string): Row {
    const row = rows.find(({ key }) => ` ${writePath(rows, key)}`.endsWith(` ${path}`));
    if (!row) {
        throw new Error(`the game doesn't have the row ${path}`);
    }

    return row;
}

/** Writes the names from the object, room or script of a row down to the row, like `obj_enemy Create take_hit`. */
export function writePath(rows: Row[], key: number): string {
    const { name, parent } = rows[key];

    return parent < 0 || ['folder', 'section'].includes(rows[parent].kind) ? name : `${writePath(rows, parent)} ${name}`;
}

// returns the text of a document with the target of each token that the filter keeps after the token, as the path of a
// row or as the target itself. Puts a `=` before the target of a declaration
function writeTargetsOf(document: Document, fileId: number, rows: Row[], isShown: (token: Token) => boolean): string {
    return readTokens(document).filter(isShown).reduceRight((text, { start, length, flags, target }) => {
        const row = rows.find(({ key }) => formatTarget({ fileId, key }) === target);
        const sign = hasModifier(flags, 'declaration') ? '=' : '';

        return `${text.slice(0, start + length)}<${sign}${row ? writePath(rows, row.key) : target}>${text.slice(start + length)}`;
    }, document.text);
}

/**
 * Returns the text of a document with the path of the function that each linked name points at after the name, like
 * `take_hit<obj_enemy Create take_hit>(1)`.
 */
export function writeLinks(document: Document, fileId: number, rows: Row[]): string {
    return writeTargetsOf(document, fileId, rows, ({ kind, flags }) => kind === 'function' && flags === 0);
}

/**
 * Returns the text of a document with the target of each name after the name, like `var total<=L:0> = arg1<L:1>`, where
 * the `=` marks the declaration.
 */
export function writeTargets(document: Document, fileId: number, rows: Row[]): string {
    return writeTargetsOf(document, fileId, rows, ({ length }) => length > 0);
}
