import type { IOperatorInformation } from 'wasmparser/dist/esm/WasmParser.js';
import { readerStates } from './codes';
import { createReader, type ModuleEntry, type WasmModule } from './module';

/** Entry -> the functions whose code uses the entry. */
export type EntryUsers = Map<ModuleEntry, Set<ModuleEntry>>;

// the operators between 2 turns of the worker's message loop, so a cancel stops a long pass
const operatorsPerTurn = 100_000;

/**
 * Reads the code of every function once and collects the users of each function and global, through `call`,
 * `return_call`, `ref.func`, `global.get` and `global.set`. Doesn't collect `call_indirect`, whose callee comes from
 * the table at run time.
 */
export async function collectUsers(bytes: Uint8Array<ArrayBuffer>, module: WasmModule, yieldTurn: () => Promise<void>): Promise<EntryUsers> {
    const reader = createReader(bytes);
    const users: EntryUsers = new Map();
    const defined = module.entries.function.filter(entry => entry.imported === undefined);
    let bodyIndex = -1;
    let operators = 0;

    function addUser(entry: ModuleEntry | undefined) {
        const user = defined[bodyIndex];
        if (entry && user) {
            users.set(entry, (users.get(entry) ?? new Set()).add(user));
        }
    }

    while (reader.read()) {
        const state = reader.state as number;
        if (state === readerStates.error) {
            throw reader.error;
        }
        if (state === readerStates.endWasm) {
            break;
        }
        if (state === readerStates.beginFunctionBody) {
            bodyIndex++;
        } else if (state === readerStates.codeOperator) {
            const { funcIndex, globalIndex } = reader.result as IOperatorInformation;
            addUser(funcIndex === undefined ? undefined : module.entries.function[funcIndex]);
            addUser(globalIndex === undefined ? undefined : module.entries.global[globalIndex]);
            if (++operators % operatorsPerTurn === 0) {
                await yieldTurn();
            }
        }
    }

    return users;
}
