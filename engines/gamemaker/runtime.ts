import { type AssemblyExports, type EngineRuntime, loadEngineRuntime } from '../shared/dotnet/runtime';

/** The methods of the C# class `Decomp.GameMaker.Exports`, which return JSON replies. */
export interface GameMakerExports {
    Reset(): void;
    Configure(braceOnSameLine: boolean, removeSingleLineBraces: boolean, enumDeclarations: boolean, warnings: boolean): void;
    Open(fileId: number, name: string, bytes: Uint8Array): string;
    Close(fileId: number): string;
    /** Lists the game's general info, its code entries and the parts of the game that run them. */
    List(fileId: number): string;
    /** Writes the GML of the code entry with the index. */
    Read(fileId: number, index: number): string;
    /** Finds the code entries whose bytecode uses the function of the code entry with the index. */
    FindUsers(fileId: number, index: number): string;
    /** Finds the code entries whose bytecode uses the global variable with the name. */
    FindGlobalUsers(fileId: number, name: string): string;
    /** Finds the code entries whose bytecode can use the resource, the object, the room or the timeline with the name. */
    FindAssetUsers(fileId: number, name: string): string;
    /** Lists the strings that the bytecode of each code entry pushes. */
    ListStrings(fileId: number): string;
}

/** The .NET runtime in wasm with the engine's exports. */
export type GameMakerRuntime = EngineRuntime<GameMakerExports>;

const pickExports = (exports: AssemblyExports) => exports.Decomp.GameMaker.Exports;

/** Loads the .NET runtime from the URL of its `dotnet.js` once and returns it with the same exports on each call. */
export function loadRuntime(dotnetUrl: string): Promise<GameMakerRuntime> {
    return loadEngineRuntime(dotnetUrl, pickExports);
}
