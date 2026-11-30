import { failed, ok, type Reply } from '#contract/reply';
import { loadOnce } from '../shared/loading';
import { unpackBundle } from './files';
import type { NativeModule } from './module';

// Rizin's name of an architecture -> the name that a refusal gives it
const architectureNames: Record<string, string> = { mips: 'MIPS', ppc: 'PowerPC', riscv: 'RISC-V', sparc: 'SPARC' };

/** The architecture of a session's file from its headers, with the name that a refusal gives it, like `MIPS`. */
export interface Architecture {
    arch: string;
    bits: number;
    name: string;
}

/**
 * Reads the architecture of a session's file from its headers, because Rizin's disassembler falls back to another
 * one without a plugin for the file's.
 */
export function readArchitecture(module: NativeModule, session: number): Architecture {
    const { arch = '', bits = 0 }: { arch?: string; bits?: number } = JSON.parse(module.runCommand(session, 'iIj') || '{}');

    return { arch, bits, name: arch === 'arm' ? `${bits}-bit ARM` : (architectureNames[arch] ?? arch) };
}

/**
 * Returns the compiled language that Ghidra decompiles a session's file with, by the file's processor and bits, as its
 * path below `sleigh`, like `x86/x86-64.sla`, or a refusal for an architecture whose languages the module doesn't
 * have, like MIPS. 32-bit ARM and Thumb code get ARMv7's language.
 */
export function findLanguage(module: NativeModule, session: number): Reply<string> {
    const { arch, bits, name } = readArchitecture(module, session);
    if (arch === 'x86') {
        return ok(bits === 64 ? 'x86/x86-64.sla' : 'x86/x86.sla');
    }
    if (arch === 'arm') {
        return ok(bits === 64 ? 'AARCH64/AARCH64.sla' : 'ARM/ARM7_le.sla');
    }

    return failed(`The native engine can't decompile ${name} code.`);
}

// writes a language file, like `x86/x86-64.sla`, into its processor's folder, where Ghidra finds it
function writeLanguageFile(module: NativeModule, path: string, bytes: Uint8Array) {
    const [processor, name] = path.split('/');
    const folder = `/sleigh/Ghidra/Processors/${processor}/data/languages`;
    module.fs.mkdirTree(folder);
    module.fs.writeFile(`${folder}/${name}`, bytes);
}

/**
 * Returns the function that writes a compiled language into the module's file system before its first decompile.
 * Writes every processor's specification files with the first call, even without a language, because Ghidra lists its
 * languages from the processors' `.ldefs` files. Shares a pending write with later calls and forgets a failed write, so
 * a failed fetch tries again with the next call.
 */
export function createLanguageWriter(module: NativeModule): (language?: string) => Promise<void> {
    const writeSpecifications = loadOnce(async () => {
        for (const { path, bytes } of unpackBundle(await module.fetchFile('sleigh/specs.bundle'))) {
            writeLanguageFile(module, path, bytes);
        }
    });
    // language, like `x86/x86-64.sla` -> the write of the language
    const writes = new Map<string, () => Promise<void>>();

    return async language => {
        await writeSpecifications();
        if (language === undefined) {
            return;
        }

        if (!writes.has(language)) {
            writes.set(language, loadOnce(async () => writeLanguageFile(module, language, await module.fetchFile(`sleigh/${language}`))));
        }
        await writes.get(language)!();
    };
}

/**
 * Starts writing the language of a session's file without waiting for it, because the first decompile then doesn't
 * wait for its fetch. A failed write gets ignored here because that decompile writes the language again.
 */
export function writeLanguageEarly(writeLanguage: (language?: string) => Promise<void>, module: NativeModule, session: number) {
    const language = findLanguage(module, session);
    if (language.value !== undefined) {
        writeLanguage(language.value).catch(() => undefined);
    }
}
