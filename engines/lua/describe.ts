import type { Description } from '#contract/engine';
import type { FoundRow } from '../shared/engine';
import type { ScriptFunction } from './document';
import type { OpenFile } from './open-file';
import { findRowScript, type ListedScript } from './rows';

function writeFormat(dialect: ListedScript['dialect']): string {
    if (dialect === null) {
        return 'Lua source';
    }

    return dialect === 'luajit' ? 'LuaJIT' : dialect.replace('lua', 'Lua ');
}

function listScriptFacts({ dialect, sourcePath, missingReason }: ListedScript): Description['facts'] {
    if (missingReason !== null) {
        return [];
    }

    const facts: Description['facts'] = [['format', writeFormat(dialect)]];
    if (sourcePath !== '') {
        facts.push(['source', sourcePath]);
    }

    return facts;
}

// lists the function's lines in the bytecode's source. Returns an empty list for a stripped LuaJIT file because
// stripping removes the lines, and for plain source because the editor shows the same lines
function listLines({ sourceStart, sourceEnd }: ScriptFunction, dialect: ListedScript['dialect']): Description['facts'] {
    if (sourceStart === 0) {
        return [];
    }
    if (sourceStart === sourceEnd) {
        // only writes the first line for LuaJIT because unluac-js returns equal numbers for a function on 2 lines too
        return [[dialect === 'luajit' ? 'first line' : 'line', String(sourceStart)]];
    }

    // adds 1 because unluac-js ends a LuaJIT function of more than 2 lines on the line before its last one
    return [['lines', `${sourceStart}-${dialect === 'luajit' ? sourceEnd + 1 : sourceEnd}`]];
}

/**
 * Describes a function with its declaration in the script's text, a script with its name and format, a resource with
 * its path and size, a folder with its path or the section of the resources with its name.
 */
export function describeRow({ file: { listing }, row: { key, name, detail, parent } }: FoundRow<OpenFile>): Description {
    const script = findRowScript(listing, key);
    if (!script) {
        return { text: name, container: null, facts: detail === '' ? [] : [['size', detail]], missingFile: null };
    }

    const container = listing.rows[parent]?.name ?? null;
    const scriptKey = listing.rows[script.firstRow].key;
    if (key === scriptKey) {
        return { text: name, container, facts: listScriptFacts(script), missingFile: null };
    }

    const { text, dialect, functions } = script;
    const described = functions[key - scriptKey - 1];
    const declaration = text.slice(described.start, described.parametersEnd);

    return { text: declaration, container, facts: listLines(described, dialect), missingFile: null };
}
