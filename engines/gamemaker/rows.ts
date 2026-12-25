import type { Row } from '#contract/rows';
import type { Kind } from '#contract/symbols';
import { writeNotShown } from '../shared/notes';
import { nameEvent } from './events';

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
}

const scriptPrefix = 'gml_GlobalScript_';
const functionPrefix = 'gml_Script_';
// the text on the row of an object, a room or a timeline without a name, which only a broken game has
const noName = '(no name)';

function removePrefix(text: string, prefix: string): string {
    return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function nameScript(name: string): string {
    return removePrefix(removePrefix(name, scriptPrefix), functionPrefix);
}

// returns a function's name without the code entry that declares the function, which the compiler writes after an `@`
// since 2024 and at the end before that, or `undefined` for a function or a struct whose name the compiler made up
function nameFunction(name: string, parentName: string): string | undefined {
    const [ownName, ...declarers] = removePrefix(name, functionPrefix).split('@');
    const shortName = ownName.endsWith(`_${parentName}`) ? ownName.slice(0, -parentName.length - 1) : ownName;
    // looks for `_anon_` in the middle too, because a function's name ends with the function around it before 2024
    const isMadeUp = shortName.startsWith('___struct___')
        || shortName === 'anon'
        || (`_${shortName}`.includes('_anon_') && shortName.includes('_gml_'))
        || declarers.includes('anon');

    return isMadeUp ? undefined : shortName;
}

/**
 * Lists a game's rows, which are the sections Objects, Rooms, Scripts, Timelines and Other Code with the code below
 * them. A row's key is its index. A section, an object, a room or a timeline without code doesn't have a row.
 */
export function listRows({ entries, objects, rooms, scripts, globalScripts, timelines }: GameListing): Row[] {
    const rows: Row[] = [];
    const listed = new Set<number>();
    const scriptFiles = new Set(globalScripts);
    const functions = Map.groupBy(entries.filter(({ name, parent }) => name !== null && parent !== null), ({ parent }) => parent!);

    function add(kind: Kind, name: string, parent: number, detail = ''): number {
        return rows.push({ kind, flags: 0, parent, key: rows.length, name, detail, hiddenViews: 0 }) - 1;
    }

    // adds a row with the rows below it, or no row when nothing is below it
    function addGroup(kind: Kind, name: string, parent: number, addChildren: (group: number) => void) {
        const group = add(kind, name, parent);
        addChildren(group);
        if (rows.length === group + 1) {
            rows.pop();
        }
    }

    function listFunctionNames(code: number): string[] {
        const names = (functions.get(code) ?? []).map(({ name }) => nameFunction(name!, entries[code].name!));

        return names.filter(name => name !== undefined);
    }

    // adds a row for a code entry with a row for each function that the entry declares
    function addCode(code: number | null, kind: Kind, name: string, parent: number, detail = '') {
        if (code === null || !entries[code].canDecompile) {
            return;
        }

        listed.add(code);
        const row = add(kind, name, parent, detail);
        for (const functionName of listFunctionNames(code)) {
            add('function', functionName, row);
        }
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
        const functionNames = listFunctionNames(code);
        if (functionNames.length === 1 && functionNames[0] === name) {
            listed.add(code);
            add('function', name, parent);
        } else {
            addCode(code, scriptFiles.has(code) ? 'resource' : 'function', name, parent);
        }
    }

    const objectNames = objects.map(({ name }) => name);

    addGroup('section', 'Objects', -1, section => {
        for (const { name, events } of objects) {
            addGroup('class', name ?? noName, section, object => {
                for (const { type, subtype, code } of events) {
                    addCode(code, 'event', nameEvent(type, subtype, objectNames), object);
                }
            });
        }
    });

    addGroup('section', 'Rooms', -1, section => {
        for (const { name, creationCode, instances } of rooms) {
            addGroup('resource', name ?? noName, section, room => {
                addCode(creationCode, 'event', 'Creation Code', room);
                for (const instance of instances) {
                    const instanceName = `${instance.object ?? noName} ${instance.id}`;
                    addCode(instance.creationCode, 'event', instanceName, room, 'Creation Code');
                    addCode(instance.preCreateCode, 'event', instanceName, room, 'Pre-Create');
                }
            });
        }
    });

    addGroup('section', 'Scripts', -1, section => {
        for (const [code, name] of nameScripts()) {
            addScript(code, name, section);
        }
    });

    addGroup('section', 'Timelines', -1, section => {
        for (const { name, moments } of timelines) {
            addGroup('resource', name ?? noName, section, timeline => {
                for (const { step, code } of moments) {
                    addCode(code, 'event', `Moment ${step}`, timeline);
                }
            });
        }
    });

    addGroup('section', 'Other Code', -1, section => {
        for (const [code, { name }] of entries.entries()) {
            if (!listed.has(code)) {
                addCode(code, 'resource', name!, section);
            }
        }
    });

    return rows;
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
