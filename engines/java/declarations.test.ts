import type { CodeAttribute } from '@katana-project/asm/attr';
import { expect, mock, test } from 'bun:test';
import { openZip } from '../shared/zip';
import { findAttribute, readClass, readDeclarations, readStrings, readSymbols, readUses } from './classfile';
import { fixture } from './fixture';
import { readMembers } from './members';

// reads the bytes of each class in the fixture's 2 JARs
async function readFixtureClasses(): Promise<Uint8Array[]> {
    const classes: Uint8Array[] = [];

    for (const file of [fixture.file, fixture.linked.file]) {
        const zip = openZip(await file.bytes());
        for (const entry of zip.names.filter(name => name.endsWith('.class'))) {
            classes.push((await zip.read(entry))!);
        }
    }

    return classes;
}

test("readDeclarations reads the same symbols, members, uses and strings of the fixture's classes as readClass", async () => {
    for (const bytes of await readFixtureClasses()) {
        const [declared, whole] = [readDeclarations(bytes), readClass(bytes)];
        const [symbols, wholeSymbols] = [readSymbols(declared), readSymbols(whole)];

        expect(symbols).toEqual(wholeSymbols);
        expect(readMembers(declared, symbols)).toEqual(readMembers(whole, wholeSymbols));
        expect(readUses(declared)).toEqual(readUses(whole));
        expect(readStrings(declared, symbols.name)).toEqual(readStrings(whole, symbols.name));
    }
});

test("readDeclarations only decodes a method's instructions once they're read", async () => {
    const instructions = await import('@katana-project/asm/insn');
    const readInstructions = mock(instructions.readInsns);
    mock.module('@katana-project/asm/insn', () => ({ ...instructions, readInsns: readInstructions }));

    const methods = (await readFixtureClasses()).flatMap(bytes => readDeclarations(bytes).methods);
    const codes = methods.flatMap(method => findAttribute<CodeAttribute>(method, 'Code') ?? []);

    expect(codes.length).toBeGreaterThan(0);
    expect(readInstructions).toHaveBeenCalledTimes(0);
    expect(codes[0].insns.length).toBeGreaterThan(0);
    expect(codes[0].insns).toBe(codes[0].insns);
    expect(readInstructions).toHaveBeenCalledTimes(1);
});
