import { formatTarget } from '#contract/document';
import type { Description } from '#contract/engine';
import { type MethodType, tryParseType, type Type } from '@katana-project/asm/type';
import type { OpenFile } from './handlers';
import { simpleName, writeType } from './types';

/** The open files by id. */
export type OpenFiles = Map<number, OpenFile>;

/** The place of a row in the open files, as the file id and the index in `rows`. */
export interface RowPlace {
    fileId: number;
    index: number;
}

/** A member key's parts, like `drawing/Main`, `sum` and `([I)I` for `drawing/Main#sum#([I)I`. */
export interface MemberKey {
    owner: string;
    name: string;
    descriptor: string;
    /** The descriptor's type. */
    type: Type;
}

function writeDottedName(name: string): string {
    return name.replaceAll('/', '.').replaceAll('$', '.');
}

function parseDescriptor(text: string): Type | undefined {
    const type = tryParseType(text);

    return type?.value === text ? type : undefined;
}

/**
 * Splits a member key, or returns `undefined` for a class's key. Takes the descriptor after the last `#` whose rest is
 * a whole descriptor. Takes the owner before the last `#` before it whose start `hasOwner` accepts, or before the last
 * `#` when `hasOwner` accepts none, because a class's or member's name can have a `#` too.
 */
export function splitMemberKey(key: string, hasOwner: (owner: string) => boolean = () => false): MemberKey | undefined {
    let descriptorAt = key.lastIndexOf('#');
    let type = parseDescriptor(key.slice(descriptorAt + 1));
    while (descriptorAt > 0 && !type) {
        descriptorAt = key.lastIndexOf('#', descriptorAt - 1);
        type = parseDescriptor(key.slice(descriptorAt + 1));
    }

    const ownerEnds: number[] = [];
    for (let at = key.lastIndexOf('#', descriptorAt - 1); at > 0; at = key.lastIndexOf('#', at - 1)) {
        ownerEnds.push(at);
    }

    const ownerEnd = ownerEnds.find(at => hasOwner(key.slice(0, at))) ?? ownerEnds[0];
    if (!type || descriptorAt <= 0 || ownerEnd === undefined || ownerEnd + 1 === descriptorAt) {
        return undefined;
    }

    return { owner: key.slice(0, ownerEnd), name: key.slice(ownerEnd + 1, descriptorAt), descriptor: key.slice(descriptorAt + 1), type };
}

/** Finds the row of a class or member key in the open files, the first file first. */
export function findKeyRow(files: OpenFiles, key: string, first?: number): RowPlace | undefined {
    const order = first === undefined ? [...files.keys()] : [first, ...[...files.keys()].filter(fileId => fileId !== first)];

    for (const fileId of order) {
        const index = files.get(fileId)?.keys.get(key);
        if (index !== undefined) {
            return { fileId, index };
        }
    }

    return undefined;
}

/**
 * Finds the row of a member of a class or of a class that the class extends or implements, because code uses an
 * inherited member with the subclass as the owner. Returns `'hidden'` for a member that an open file has without a row,
 * like a lambda's method, and `undefined` for a member that no open file has.
 */
export function findMember(files: OpenFiles, owner: string, name: string, descriptor: string, first?: number): RowPlace | 'hidden' | undefined {
    const queue = [owner];
    const seen = new Set(queue);

    while (queue.length > 0) {
        const current = queue.shift()!;
        const key = `${current}#${name}#${descriptor}`;
        const found = findKeyRow(files, key, first);
        if (found) {
            return found;
        }
        if ([...files.values()].some(file => file.hiddenKeys.has(key))) {
            return 'hidden';
        }

        const symbols = [...files.values()].find(file => file.classes.has(current))?.classes.get(current)?.symbols;
        for (const next of [symbols?.superName, ...(symbols?.interfaces ?? [])]) {
            if (next !== undefined && !seen.has(next)) {
                seen.add(next);
                queue.push(next);
            }
        }
    }

    return undefined;
}

/** Describes a row of an open file, or returns `null` for a row without a signature. */
export function describeRow(file: OpenFile, index: number): Description | null {
    const key = file.rowKeys[index];
    if (key.endsWith('/')) {
        return { text: `package ${file.rows[index].name}`, container: null, facts: [], missingFile: null };
    }

    const isClass = file.classes.has(key);
    const owner = isClass ? key : splitMemberKey(key, name => file.classes.has(name))?.owner;
    const found = owner === undefined ? undefined : file.classes.get(owner);
    const signature = isClass ? found?.symbols.signature : found?.members.find(member => member.key === key)?.signature;
    if (owner === undefined || signature === undefined) {
        return null;
    }

    const outer = isClass ? file.outers.get(owner) : owner;
    const folder = owner.slice(0, Math.max(0, owner.lastIndexOf('/')));
    const container = outer !== undefined ? writeDottedName(outer) : folder === '' ? null : writeDottedName(folder);

    return { text: signature, container, facts: [], missingFile: null };
}

/** Describes a symbol outside the open files with the declaration from its key, like `String trim()`. */
export function describeOutside(key: string): Description {
    const member = splitMemberKey(key);
    if (!member) {
        return { text: writeDottedName(key), container: null, facts: [], missingFile: null };
    }

    const { owner, name, type } = member;
    const container = writeDottedName(owner);
    const { parameters, returnType } = type as Partial<MethodType>;
    if (!parameters || !returnType) {
        return { text: `${writeType(type)} ${name}`, container, facts: [], missingFile: null };
    }

    const shownName = name === '<init>' ? simpleName(owner).split('.').at(-1)! : name;
    const returned = name === '<init>' ? '' : `${writeType(returnType)} `;

    return { text: `${returned}${shownName}(${parameters.map(writeType).join(', ')})`, container, facts: [], missingFile: null };
}

/**
 * Returns the target of the row that an open file has for an outside target's symbol, or `null` when no open file has a
 * row for the symbol.
 */
export function resolveOutside(files: OpenFiles, key: string): string | null {
    const member = splitMemberKey(key, owner => [...files.values()].some(file => file.classes.has(owner)));
    const found = findKeyRow(files, key) ?? (member && findMember(files, member.owner, member.name, member.descriptor));

    return found === undefined || found === 'hidden' ? null : formatTarget({ fileId: found.fileId, key: found.index });
}
