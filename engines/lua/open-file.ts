import { CanceledError } from '#contract/reply';
import type { Row } from '#contract/rows';
import type { EngineFile } from '../shared/engine';
import { LoadError } from '../shared/loading';
import type { Part } from '../shared/part-queue';
import { waitAtMost } from '../shared/waiting';
import type { Decompiled } from './decompiler';
import { failScript, finishScript, type LuaFile, type Script, writeNote } from './files';
import { readSharedNames, type SharedNames } from './links';
import { listRows, type LuaRows } from './rows';

/** The rows and scripts of an open file, which a new listing replaces after the decompiler finishes a script. */
export interface FileListing extends LuaRows {
    /** The text on the file's row, which counts the scripts that wait and the scripts and functions with a problem. */
    note: string;
    /** Whether a script waits for the decompiler, without the scripts that the decompiler only tries again. */
    isPartial: boolean;
    /** The names that the scripts share, or `undefined` before the first document or search for users needs them. */
    sharedNames?: SharedNames;
    /**
     * The targets of the scripts that use each row, by the row's target, or `undefined` before the first search for
     * users.
     */
    users?: Map<string, string[]>;
}

/** A script's part of the decompiler's queue. */
interface ScriptPart extends Part<Decompiled> {
    /** Resolves after the script has its code or the reason for the missing code, or after the file closes. */
    finished: Promise<void>;
}

/** An open file whose compiled scripts get their code while the file is open. */
export class OpenFile implements EngineFile {
    private kept?: FileListing;
    // script's path -> the part of a script that waits
    private readonly parts = new Map<string, ScriptPart>();
    // the paths of the scripts that still waited when the engine wrote their last document
    private readonly waitingDocuments = new Set<string>();

    /** `decompile` queues the bytecode of a script for the decompiler. */
    constructor(
        readonly name: string,
        private readonly content: LuaFile,
        private readonly decompile: (bytecode: Uint8Array) => Part<Decompiled>,
    ) {}

    get listing(): FileListing {
        const { scripts, resources } = this.content;
        this.kept ??= { ...listRows(scripts, resources), note: writeNote(this.content), isPartial: scripts.some(({ isWaiting }) => isWaiting) };

        return this.kept;
    }

    get rows(): Row[] {
        return this.listing.rows;
    }

    get note(): string {
        return this.listing.note;
    }

    get isPartial(): boolean {
        return this.listing.isPartial;
    }

    private replace(script: Script) {
        const { scripts } = this.content;
        scripts[scripts.findIndex(({ path }) => path === script.path)] = script;
        this.kept = undefined;
    }

    // keeps the script and the listing when the decompiler doesn't load again for a script without its code, because
    // the page would otherwise list the file and read the script's document again and again
    private queue(script: Script, bytecode: Uint8Array): ScriptPart {
        const { outcome, hurry } = this.decompile(bytecode);

        const finished = outcome
            .then(outcome => finishScript(script, outcome), (error: unknown) => {
                if (error instanceof LoadError) {
                    return script.isWaiting ? failScript(script, error.message) : script;
                }
                // leaves the script as it is because the queue only drops the parts of a file that closes
                if (error instanceof CanceledError) {
                    return script;
                }

                throw error;
            })
            .then(finishedScript => {
                this.parts.delete(script.path);
                if (finishedScript !== script) {
                    this.replace(finishedScript);
                }
            });

        const part = { outcome, hurry, finished };
        this.parts.set(script.path, part);

        return part;
    }

    /** Queues each compiled script of an archive for the decompiler and returns their parts. */
    decompileScripts(): ScriptPart[] {
        return this.content.scripts.flatMap(script => (script.bytecode ? [this.queue(script, script.bytecode)] : []));
    }

    /** Checks whether a script waits for the decompiler, also a script that the decompiler didn't load for before. */
    isWaiting(path: string): boolean {
        return this.parts.has(path);
    }

    /**
     * Hurries a script for its document and waits for it until the time is over. Doesn't wait for a finished script.
     * Queues a script again when the decompiler didn't load for it, unless the script's last document still waited,
     * because that document didn't show the reason yet. The listing stays complete until the script has its code.
     */
    async waitForDocument(path: string, milliseconds: number, signal: AbortSignal) {
        const script = this.content.scripts.find(script => script.path === path)!;
        const wasWaiting = this.waitingDocuments.delete(path);
        let part = this.parts.get(path);
        if (!part && script.bytecode && !wasWaiting) {
            part = this.queue(script, script.bytecode);
        }
        if (!part) {
            return;
        }

        part.hurry();
        await waitAtMost(part.finished, milliseconds, signal);
        if (this.isWaiting(path)) {
            this.waitingDocuments.add(path);
        }
    }
}

/** Reads the names that the scripts of a listing share once and keeps them with the listing. */
export async function readNamesOnce(listing: FileListing, signal: AbortSignal): Promise<SharedNames> {
    listing.sharedNames ??= await readSharedNames(listing.scripts, signal);

    return listing.sharedNames;
}
