import { parseTarget } from '#contract/document';
import type { Description } from '#contract/engine';
import type { ScriptFunction } from './document';
import type { OpenFile } from './handlers';
import { findRowScript, type ListedScript } from './rows';

/** A row of an open file. */
export interface FoundRow {
    fileId: number;
    file: OpenFile;
    index: number;
}

/** Finds the row of a row target, or returns `undefined` for another target or a row that no open file has. */
export function findTargetRow(files: Map<number, OpenFile>, target: string): FoundRow | undefined {
    const parsed = parseTarget(target);
    if (!('fileId' in parsed)) {
        return undefined;
    }

    const { fileId, key: index } = parsed;
    const file = files.get(fileId);

    return file?.rows[index] && { fileId, file, index };
}

function writeFormat(dialect: ListedScript['dialect']): string {
    if (dialect === null) {
        return 'Lua source';
    }

    return dialect === 'luajit' ? 'LuaJIT' : dialect.replace('lua', 'Lua ');
}

function listScriptFacts({ dialect, sourcePath }: ListedScript): Description['facts'] {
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
 * its path and size, a folder with its path or the section of the resources with its name. Returns `null` for a target
 * that isn't a row of an open file.
 */
export function describeTarget(files: Map<number, OpenFile>, target: string): Description | null {
    const found = findTargetRow(files, target);
    if (!found) {
        return null;
    }

    const { file, index } = found;
    const { name, detail, parent } = file.rows[index];
    const script = findRowScript(file, index);
    if (!script) {
        return { text: name, container: null, facts: detail === '' ? [] : [['size', detail]], missingFile: null };
    }

    const container = file.rows[parent]?.name ?? null;
    if (index === script.firstRow) {
        return { text: name, container, facts: listScriptFacts(script), missingFile: null };
    }

    const { text, dialect, firstRow, functions } = script;
    const described = functions[index - firstRow - 1];
    const declaration = text.slice(described.start, described.parametersEnd);

    return { text: declaration, container, facts: listLines(described, dialect), missingFile: null };
}
