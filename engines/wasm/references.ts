import type { IOperatorInformation } from 'wasmparser/dist/esm/WasmParser.js';
import { readerStates, sectionIds } from './codes';
import { type ByteRange, createReader, type ModuleEntry, type WasmModule, writeLeb } from './module';

/** Entry -> the functions whose code uses the entry. */
export type EntryUsers = Map<ModuleEntry, Set<ModuleEntry>>;

// the operators between 2 turns of the worker's message loop, so the page can cancel a long search
const operatorsPerTurn = 100_000;

// reads the operators of a function's body as a module of its own, up to the first operator that is damaged
function* readOperators(bytes: Uint8Array<ArrayBuffer>, { start, end }: ByteRange): Generator<IOperatorInformation> {
    const codeStart = [sectionIds.code, ...writeLeb(end - start + 1), 1];
    const code = new Uint8Array(8 + codeStart.length + end - start);
    code.set(bytes.subarray(0, 8));
    code.set(codeStart, 8);
    code.set(bytes.subarray(start, end), 8 + codeStart.length);

    const reader = createReader(code);
    // the reader throws for some damaged operators and has the error state for the others
    const readNext = () => {
        try {
            return reader.read() && (reader.state as number) !== readerStates.error;
        } catch {
            return false;
        }
    };
    while (readNext()) {
        if ((reader.state as number) === readerStates.codeOperator) {
            yield reader.result as IOperatorInformation;
        }
    }
}

/**
 * Reads the code of every function once and collects the users of each function and global, through `call`,
 * `return_call`, `ref.func`, `global.get` and `global.set`. Doesn't collect `call_indirect`, whose callee comes from
 * the table at run time. A function with damaged code only counts as a user of what it uses before the damage.
 */
export async function collectUsers(bytes: Uint8Array<ArrayBuffer>, module: WasmModule, yieldTurn: () => Promise<void>): Promise<EntryUsers> {
    const users: EntryUsers = new Map();
    let operators = 0;

    function addUser(entry: ModuleEntry | undefined, user: ModuleEntry) {
        if (entry) {
            users.set(entry, (users.get(entry) ?? new Set()).add(user));
        }
    }

    for (const user of module.entries.function) {
        if (!user.body) {
            continue;
        }

        for (const { funcIndex, globalIndex } of readOperators(bytes, user.body)) {
            addUser(funcIndex === undefined ? undefined : module.entries.function[funcIndex], user);
            addUser(globalIndex === undefined ? undefined : module.entries.global[globalIndex], user);
            if (++operators % operatorsPerTurn === 0) {
                await yieldTurn();
            }
        }
    }

    return users;
}
