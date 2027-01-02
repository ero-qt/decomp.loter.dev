import type { Token } from '#contract/document';
import type { TextEditorOptions, WorkspaceConfiguration } from 'vscode';
import type { ReadDocument } from '../files/files';

// reads a size like the workbench reads it from `settings.json`, where the user can write any value
function readSize(value: unknown, defaultSize: number): number {
    const size = parseInt(String(value), 10);

    return Number.isNaN(size) ? defaultSize : Math.min(Math.max(size, 1), 100);
}

/** Returns the text of 1 indentation level, spaces or a tab, from an editor's options or the `editor` settings. */
export function readIndent({ insertSpaces, indentSize, tabSize }: TextEditorOptions | WorkspaceConfiguration): string {
    // takes the tab size for the default `indentSize`, which is the text `tabSize`
    return insertSpaces && insertSpaces !== 'false' ? ' '.repeat(readSize(indentSize, readSize(tabSize, 4))) : '\t';
}

/**
 * Writes each tab at the start of a document's lines as `indent`, except in the lines that start inside a string, and
 * moves the tokens along. Returns the same document for an indent of a tab and for a text without a tab at the start of
 * a line.
 */
export function indentDocument(read: ReadDocument, indent: string): ReadDocument {
    if (indent === '\t' || !(read.text.startsWith('\t') || read.text.includes('\n\t'))) {
        return read;
    }

    const stringLines = new Set(read.stringLines);
    const lines: string[] = [];
    const tokens: Token[] = [];
    let lineEnd = -1;
    let addedLength = 0;
    for (const line of read.text.split('\n')) {
        const isInString = stringLines.has(lines.length);
        let tabCount = 0;
        while (!isInString && line[tabCount] === '\t') {
            tabCount++;
        }

        lines.push(indent.repeat(tabCount) + line.slice(tabCount));
        lineEnd += 1 + line.length;
        addedLength += tabCount * (indent.length - 1);

        // moves the line's tokens, which are in the text's order
        for (let token = read.tokens[tokens.length]; token && token.start <= lineEnd; token = read.tokens[tokens.length]) {
            tokens.push({ ...token, start: token.start + addedLength });
        }
    }

    return { ...read, text: lines.join('\n'), tokens };
}
