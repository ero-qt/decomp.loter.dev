import { parseTarget } from '#contract/document';
import type { Description } from '#contract/engine';
import type { OpenFile } from './handlers';
import { findSourcePath } from './rows';

/** A row of an open file. */
interface FoundRow {
    file: OpenFile;
    index: number;
}

/** Finds the row of a row target, or returns `undefined` for another target or a row that no open file has. */
export function findTargetRow(files: Map<number, OpenFile>, target: string): FoundRow | undefined {
    const parsed = parseTarget(target);
    const file = 'fileId' in parsed ? files.get(parsed.fileId) : undefined;

    return file && 'key' in parsed && file.rows[parsed.key] ? { file, index: parsed.key } : undefined;
}

function describeScript({ rows: [script], rowFunctions: [main], dialect }: OpenFile): Description {
    const source = findSourcePath(main.name);
    const facts: Description['facts'] = [['format', dialect === 'luajit' ? 'LuaJIT' : dialect.replace('lua', 'Lua ')]];
    if (source !== '') {
        facts.push(['source', source]);
    }

    return { text: script.name, container: null, facts, missingFile: null };
}

// lists the function's lines in the source, or nothing for a stripped LuaJIT file because stripping removes the lines
function listLines({ rowFunctions, dialect }: OpenFile, index: number): Description['facts'] {
    const { lineStart, lineEnd } = rowFunctions[index];
    if (lineStart === 0) {
        return [];
    }
    if (lineStart === lineEnd) {
        // only writes the first line for LuaJIT because unluac-js returns equal numbers for a function on 2 lines too
        return [[dialect === 'luajit' ? 'first line' : 'line', String(lineStart)]];
    }

    // adds 1 because unluac-js ends a LuaJIT function of more than 2 lines on the line before its last one
    return [['lines', `${lineStart}-${dialect === 'luajit' ? lineEnd + 1 : lineEnd}`]];
}

/**
 * Describes a function with its declaration in the decompiled text or a script with its name and format. Returns `null`
 * for a target that isn't a row of an open file.
 */
export function describeTarget(files: Map<number, OpenFile>, target: string): Description | null {
    const found = findTargetRow(files, target);
    if (!found) {
        return null;
    }

    const { file, index } = found;
    if (index === 0) {
        return describeScript(file);
    }

    const { text, rows, declarations } = file;
    const { start, parametersStart } = declarations[index];
    const declaration = text.slice(start, text.indexOf(')', parametersStart) + 1);

    return { text: declaration, container: rows[rows[index].parent].name, facts: listLines(file, index), missingFile: null };
}
