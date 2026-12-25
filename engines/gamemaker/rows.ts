import type { Row } from '#contract/rows';
import { flagsOf, type Kind } from '#contract/symbols';
import { writeNotShown } from '../shared/notes';
import { nameEvent } from './events';
import { type Facts, listResourceFolders, type ResourceLists } from './resources';

/** A code entry of a game, whose place in the list is the index that the export `Read` takes. */
export interface CodeEntry {
    name: string | null;
    /** The index of the code entry that declares the entry as a function, or `null` for an entry of its own. */
    parent: number | null;
    canDecompile: boolean;
}

/** A game as the C# export writes it, whose parts point to a code entry with its index in `entries`. */
export interface GameListing {
    displayName: string | null;
    version: string;
    bytecodeVersion: number;
    isNative: boolean;
    entries: CodeEntry[];
    /** The objects at the places that collision events have as their subtype. */
    objects: { name: string | null; events: { type: number; subtype: number; code: number }[] }[];
    rooms: {
        name: string | null;
        creationCode: number | null;
        /** The instances that have code of their own. */
        instances: { id: number; object: string | null; creationCode: number | null; preCreateCode: number | null }[];
    }[];
    scripts: { name: string | null; code: number }[];
    /** The code entries of the scripts that run when the game starts, because they declare functions. */
    globalScripts: number[];
    timelines: { name: string | null; moments: { step: number; code: number }[] }[];
    resources: ResourceLists;
}

/** A function that a code entry declares. */
export interface RowFunction {
    /** The function's row, which is the code's own row for a script with 1 function. */
    row: Row;
    /** The index of the function's own code entry. */
    entry: number;
    /** Whether the function isn't inside another function. */
    isOutermost: boolean;
}

/** The code of a row with its own document. */
export interface RowCode {
    /** The index of the code entry, which the export `Read` takes. */
    entry: number;
    functions: RowFunction[];
}

/** A name -> the row of the function that code can call by the name, or `null` when 2 functions have the name. */
export type FunctionNames = Map<string, Row | null>;

/** The rows of a game with the code of each row that has its own document and the facts of each resource's row. */
export interface GameRows {
    rows: Row[];
    /** Row's key -> the row's code. */
    codes: Map<number, RowCode>;
    /** The scripts and the functions of scripts that all code of the game can call. */
    globals: FunctionNames;
    /** Row's key -> the facts that the row's description shows. */
    facts: Map<number, Facts>;
}

/** A function by its name in the GML, before the function has a row. */
interface NamedFunction extends Omit<RowFunction, 'row'> {
    name: string;
}

const scriptPrefix = 'gml_GlobalScript_';
const functionPrefix = 'gml_Script_';
// the text on the row of an object, a room, a timeline or a resource without a name, which only a broken game has
const noName = '(no name)';
const documentFlags = flagsOf('', 'document');

function removePrefix(text: string, prefix: string): string {
    return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function nameScript(name: string): string {
    return removePrefix(removePrefix(name, scriptPrefix), functionPrefix);
}

/**
 * Finds the key of the row whose document has the text of a row's function, which is the function's own row or the row
 * above.
 */
export function findCodeKey({ codes }: GameRows, { key, parent }: Row): number {
    return codes.has(key) ? key : parent;
}

/** Adds a function's name, or drops the row of a name that another function has too. */
export function addName(names: FunctionNames, row: Row) {
    names.set(row.name, names.has(row.name) ? null : row);
}

// removes the function around a function from the end of its name, like `Button` from `draw_Button`
function removeOuterName(name: string, functionNames: Set<string>): string {
    // starts at the first `_` because the names of the functions around the outer function follow its name
    for (let index = name.indexOf('_', 1); index > 0; index = name.indexOf('_', index + 1)) {
        if (functionNames.has(name.slice(index + 1))) {
            return name.slice(0, index);
        }
    }

    return name;
}

// returns the functions that a code entry declares, each with its name without the entry and the function around it,
// which the compiler writes after an `@` since 2024 and at the end before that. Leaves out each function and struct
// whose name the compiler made up
function nameFunctions(declared: { name: string; entry: number }[], parentName: string): NamedFunction[] {
    const isScript = parentName.startsWith(scriptPrefix);
    const functions = declared.map(({ name, entry }) => {
        const [ownName, ...declarers] = removePrefix(name, functionPrefix).split('@');
        const endsWithParent = ownName.endsWith(`_${parentName}`);

        return { name: endsWithParent ? ownName.slice(0, -parentName.length - 1) : ownName, entry, declarers, endsWithParent };
    });
    const functionNames = new Set(functions.map(({ name }) => name));

    return functions
        // looks for `_anon_` in the middle too, because a function's name ends with the function around it before 2024
        .filter(({ name, declarers }) => !(
            name.startsWith('___struct___')
            || name === 'anon'
            || (`_${name}`.includes('_anon_') && name.includes('_gml_'))
            // UndertaleModTool writes a hash and a number after `anon` when it compiles a script
            || /(?:^|_)anon_[\dA-F]{8}_\d+/.test(name)
            || declarers.includes('anon')
        ))
        // leaves the name of an event's function alone because it ends with the event outside of another function too
        .map(({ name, entry, declarers, endsWithParent }) => ({
            name: isScript && endsWithParent ? removeOuterName(name, functionNames) : name,
            entry,
            // the name of a script's function only has the script when the function is inside another function
            isOutermost: isScript ? !endsWithParent && declarers.length === 0 : declarers.length <= 1,
        }));
}

/** Returns whether GameMaker: Studio 1 or an older version compiled a game. */
export function isBeforeStudio2({ version }: GameListing): boolean {
    return Number.parseInt(version) < 2;
}

/**
 * Lists a game's rows, which are the section `Resources` with a folder for each type of resource and the folders
 * `Objects`, `Rooms`, `Scripts`, `Timelines` and `Other Code` with the code below them. A row's key is its index. Leaves
 * out an empty section or folder and each object, room or timeline without code. Each row of a code entry has its own
 * document, also when 2 events share the entry.
 */
export function listRows(listing: GameListing): GameRows {
    const { entries, objects, rooms, scripts, globalScripts, timelines, resources } = listing;
    const rows: Row[] = [];
    const codes = new Map<number, RowCode>();
    const globals: FunctionNames = new Map();
    const facts = new Map<number, Facts>();
    const listed = new Set<number>();
    const scriptFiles = new Set(globalScripts);
    const declaredFunctions = entries.flatMap(({ name, parent }, entry) => name === null || parent === null ? [] : [{ name, parent, entry }]);
    const functions = Map.groupBy(declaredFunctions, ({ parent }) => parent);

    function add(kind: Kind, name: string, parent: number, detail = '', flags = 0): number {
        return rows.push({ kind, flags, parent, key: rows.length, name, detail, hiddenViews: 0 }) - 1;
    }

    // adds a row with the rows below it, or no row when nothing is below it
    function addGroup(kind: Kind, name: string, parent: number, addChildren: (group: number) => void) {
        const group = add(kind, name, parent);
        addChildren(group);
        if (rows.length === group + 1) {
            rows.pop();
        }
    }

    function listFunctions(code: number): NamedFunction[] {
        return nameFunctions(functions.get(code) ?? [], entries[code].name!);
    }

    // adds the code of a row and the names that all code of the game can call, which are the functions of a script or
    // the script itself before 2.3
    function setCode(row: number, entry: number, declared: RowFunction[]) {
        codes.set(row, { entry, functions: declared });
        if (entries[entry].name!.startsWith(scriptPrefix)) {
            for (const { row: functionRow } of declared.filter(({ isOutermost }) => isOutermost)) {
                addName(globals, functionRow);
            }
        } else if (rows[row].kind === 'function') {
            addName(globals, rows[row]);
        }
    }

    // adds a row for a code entry with a row for each function that the entry declares
    function addCode(code: number | null, kind: Kind, name: string, parent: number, detail = '') {
        if (code === null || !entries[code].canDecompile) {
            return;
        }

        listed.add(code);
        const row = add(kind, name, parent, detail, documentFlags);
        const declared = listFunctions(code).map(({ name: functionName, entry, isOutermost }) => {
            return { row: rows[add('function', functionName, row)], entry, isOutermost };
        });
        setCode(row, code, declared);
    }

    // finds the name of each script by its code entry without the functions, which a game also has as scripts since 2.3
    function nameScripts(): Map<number, string> {
        const names = new Map<number, string>();
        for (const { name, code } of scripts) {
            if (entries[code].canDecompile) {
                names.set(code, nameScript(name ?? entries[code].name!));
            }
        }
        for (const code of globalScripts) {
            if (entries[code].canDecompile && !names.has(code)) {
                names.set(code, nameScript(entries[code].name!));
            }
        }

        return names;
    }

    // adds 1 row for a script file whose only function has the file's name, because the visitor reads the same text
    function addScript(code: number, name: string, parent: number) {
        const declared = listFunctions(code);
        if (declared.length === 1 && declared[0].name === name) {
            const [{ entry, isOutermost }] = declared;
            listed.add(code);
            const row = add('function', name, parent, '', documentFlags);
            setCode(row, code, [{ row: rows[row], entry, isOutermost }]);
        } else {
            addCode(code, scriptFiles.has(code) ? 'resource' : 'function', name, parent);
        }
    }

    const objectNames = objects.map(({ name }) => name);

    addGroup('section', 'Resources', -1, section => {
        for (const [folderName, listedResources] of listResourceFolders(resources, isBeforeStudio2(listing))) {
            addGroup('folder', folderName, section, folder => {
                for (const { name, detail, facts: resourceFacts } of listedResources) {
                    facts.set(add('resource', name ?? noName, folder, detail), resourceFacts);
                }
            });
        }
    });

    addGroup('folder', 'Objects', -1, folder => {
        for (const { name, events } of objects) {
            addGroup('class', name ?? noName, folder, object => {
                for (const { type, subtype, code } of events) {
                    addCode(code, 'event', nameEvent(type, subtype, objectNames), object);
                }
            });
        }
    });

    addGroup('folder', 'Rooms', -1, folder => {
        for (const { name, creationCode, instances } of rooms) {
            addGroup('resource', name ?? noName, folder, room => {
                addCode(creationCode, 'event', 'Creation Code', room);
                for (const instance of instances) {
                    const instanceName = `${instance.object ?? noName} ${instance.id}`;
                    addCode(instance.creationCode, 'event', instanceName, room, 'Creation Code');
                    addCode(instance.preCreateCode, 'event', instanceName, room, 'Pre-Create');
                }
            });
        }
    });

    addGroup('folder', 'Scripts', -1, folder => {
        for (const [code, name] of nameScripts()) {
            addScript(code, name, folder);
        }
    });

    addGroup('folder', 'Timelines', -1, folder => {
        for (const { name, moments } of timelines) {
            addGroup('resource', name ?? noName, folder, timeline => {
                for (const { step, code } of moments) {
                    addCode(code, 'event', `Moment ${step}`, timeline);
                }
            });
        }
    });

    addGroup('folder', 'Other Code', -1, folder => {
        for (const [code, { name }] of entries.entries()) {
            if (!listed.has(code)) {
                addCode(code, 'resource', name!, folder);
            }
        }
    });

    return { rows, codes, globals, facts };
}

/**
 * Writes the text on the file's row, which shows where a native game's code is or how many code entries don't have a
 * row.
 */
export function writeNote({ isNative, entries }: GameListing): string {
    if (isNative) {
        return "compiled to native code, which is in the game's .exe or .so file";
    }

    const nameless = entries.filter(({ name }) => name === null).length;

    return writeNotShown([nameless, 'code entry without a name', 'code entries without a name']);
}
