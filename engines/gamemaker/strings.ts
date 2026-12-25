import { formatTarget } from '#contract/document';
import type { StringUse } from '#contract/engine';
import { cutString, maxStrings } from '../shared/limits';
import type { GameRows } from './rows';

/** The strings that a code entry pushes, as the C# export writes them. */
export interface CodeStrings {
    /** The index of the code entry and then of the entries around its bytecode, from the innermost to the outermost. */
    codes: number[];
    strings: string[];
}

/**
 * Lists the strings of a game's code, each once with the row of the innermost function or code entry that has a row and
 * uses the string. Lists the strings of a code entry for each event that shares the entry.
 */
export function listStrings(fileId: number, { codes: rowCodes }: GameRows, codeStrings: CodeStrings[]): StringUse[] {
    // the keys of the rows of each code entry
    const keys = new Map<number, Set<number>>();
    for (const [key, { entry, functions }] of rowCodes) {
        for (const [index, rowKey] of [[entry, key], ...functions.map(({ entry: functionEntry, row }) => [functionEntry, row.key])]) {
            keys.set(index, (keys.get(index) ?? new Set()).add(rowKey));
        }
    }

    const uses: StringUse[] = [];
    const listed = new Set<string>();
    for (const { codes, strings } of codeStrings) {
        const innermost = codes.find(code => keys.has(code));
        const users = [...keys.get(innermost!) ?? []].map(key => formatTarget({ fileId, key }));

        for (const text of strings.filter(string => string !== '').map(cutString)) {
            for (const user of users) {
                const use = `${user} ${text}`;
                if (uses.length < maxStrings && !listed.has(use)) {
                    listed.add(use);
                    uses.push({ text, user });
                }
            }
        }
    }

    return uses;
}
