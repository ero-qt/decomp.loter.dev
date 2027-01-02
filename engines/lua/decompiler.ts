import { UnluacError } from 'unluac-js';
import { listCompiledFunctions } from './document';
import type { Script } from './files';
import { listStringLines } from './strings';
import { loadUnluac } from './unluac';

/** The parts of a script that the decompiler writes, or why it can't read the script's bytes. */
export type Decompiled =
    | { script: Pick<Script, 'text' | 'dialect' | 'sourcePath' | 'functions' | 'incompleteCount'> }
    | { unreadable: string };

// only reads a debug name that starts with `@` as a path because Lua puts `=` before any other label and uses the text
// of a script from a string as the script's name
function findSourcePath(debugName: string | null): string {
    return debugName?.startsWith('@') ? debugName.slice(1) : '';
}

// writes each 4 spaces of unluac-js's indentation as a tab, except in a line that starts inside a string
function useTabs(source: string): string {
    const stringLines = new Set(listStringLines(source));
    const lines = source.split('\n').map((line, index) => {
        return stringLines.has(index) ? line : line.replace(/^(?: {4})+/, spaces => '\t'.repeat(spaces.length / 4));
    });

    return lines.join('\n');
}

/**
 * Loads unluac-js and returns the function that decompiles a script's bytes. The function throws after a crash, which
 * can leave the decompiler's memory broken.
 */
export async function loadDecompiler(): Promise<(bytes: Uint8Array) => Promise<Decompiled>> {
    const decompile = await loadUnluac();

    return async bytes => {
        try {
            const { source, dialect, protos, failedProtos } = await decompile(bytes);
            const text = useTabs(source);
            const functions = listCompiledFunctions(text, protos);

            return { script: { text, dialect, sourcePath: findSourcePath(protos[0].name), functions, incompleteCount: failedProtos.length } };
        } catch (error) {
            if (error instanceof UnluacError) {
                return { unreadable: error.message };
            }

            throw error;
        }
    };
}
