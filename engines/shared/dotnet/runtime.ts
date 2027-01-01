import type { SettingValues } from '#contract/engine';
import type { Setting } from '#contract/manifest';
import { ok } from '#contract/reply';
import { compareRows, defaultMemberOrder, type MemberOrder } from '#contract/rows';
import { kinds } from '#contract/symbols';
import type { DotnetExports } from '../../dotnet/runtime';
import type { GameMakerExports } from '../../gamemaker/runtime';
import type { Il2CppExports } from '../../il2cpp/runtime';
import { loadOnce, loadPart } from '../loading';

/**
 * The exports of the engines' C# assemblies. `Dotnet` and `Il2Cpp` are only in the .NET engine's assembly. `GameMaker`
 * is only in the GameMaker engine's assembly.
 */
export interface AssemblyExports {
    Decomp: {
        Dotnet: { Exports: DotnetExports };
        Il2Cpp: { Exports: Il2CppExports };
        GameMaker: { Exports: GameMakerExports };
    };
}

/** The .NET runtime in wasm with the exports of an engine's assembly. */
export interface AssemblyRuntime {
    exports: AssemblyExports;
    /** Returns the size of the runtime's wasm memory, which never shrinks. */
    readMemoryBytes(): number;
}

// the part of `dotnet.js` that the engines use
interface DotnetModule {
    dotnet: {
        create(): Promise<{
            getAssemblyExports(assembly: string): Promise<AssemblyExports>;
            getConfig(): { mainAssemblyName: string };
            setModuleImports(module: string, imports: { sortMembers(memberKinds: number[], names: string[]): number[] }): void;
            Module: { HEAPU8: Uint8Array };
        }>;
    };
}

// keeps one runtime for each URL because `dotnet.js` only loads its native module once in a process
const runtimes = new Map<string, Promise<AssemblyRuntime>>();

let memberOrder = defaultMemberOrder;

/** Changes the order of a type's members in the C# that the runtimes write after the call. */
export function setMemberOrder(order: MemberOrder) {
    memberOrder = order;
}

// returns the indexes of a type's members, given by the numbers of their kinds and their row names, in the order of the
// Symbols view, which .NET can't sort by because the runtime doesn't have culture data
function sortMembers(memberKinds: number[], names: string[]): number[] {
    const members = names.map((name, index) => ({ kind: kinds[memberKinds[index]], name }));

    // compares the members below a class because every kind of type has the same order of members
    return [...members.keys()].sort((first, second) => compareRows(members[first], members[second], memberOrder, 'class'));
}

async function startRuntime(dotnetUrl: string): Promise<AssemblyRuntime> {
    const { dotnet }: DotnetModule = await import(dotnetUrl);
    const { getAssemblyExports, getConfig, setModuleImports, Module } = await dotnet.create();
    setModuleImports('members', { sortMembers });
    const exports = await getAssemblyExports(getConfig().mainAssemblyName);

    return { exports, readMemoryBytes: () => Module.HEAPU8.length };
}

// loads the .NET runtime from the URL of its `dotnet.js` on the first call and returns the same runtime after that.
// Forgets a failed load, so the next call loads again, because the connection can come back.
function loadAssemblyRuntime(dotnetUrl: string): Promise<AssemblyRuntime> {
    let runtime = runtimes.get(dotnetUrl);
    if (!runtime) {
        runtime = startRuntime(dotnetUrl).catch((error: unknown) => {
            runtimes.delete(dotnetUrl);
            throw error;
        });
        runtimes.set(dotnetUrl, runtime);
    }

    return runtime;
}

/** The .NET runtime in wasm with the exports of 1 engine's C# class. */
export interface EngineRuntime<Exports> {
    exports: Exports;
    /** Returns the size of the runtime's wasm memory, which never shrinks. */
    readMemoryBytes(): number;
}

/** Loads the runtime like `loadAssemblyRuntime` with the exports that `pickExports` takes from the assembly's. */
export async function loadEngineRuntime<Exports>(
    dotnetUrl: string,
    pickExports: (exports: AssemblyExports) => Exports,
): Promise<EngineRuntime<Exports>> {
    const { exports, readMemoryBytes } = await loadAssemblyRuntime(dotnetUrl);

    return { exports: pickExports(exports), readMemoryBytes };
}

/**
 * Returns the function that loads the exports of an engine's runtime and empties the runtime on the first call, because
 * a process loads `dotnet.js` once and the runtime can still have the files of earlier handlers. The function throws a
 * load error like `loadPart` when the runtime doesn't load.
 */
export function loadExportsOnce<Exports extends { Reset(): void }>(
    loadRuntime: () => Promise<EngineRuntime<Exports>>,
    engineName: string,
): () => Promise<Exports> {
    return loadOnce(async () => {
        const { exports } = await loadPart(loadRuntime, 'its runtime', engineName);
        exports.Reset();

        return exports;
    });
}

/**
 * Returns `configure`, which keeps the changed values of an engine's settings, and `useExports`, which loads the
 * exports and calls `writeSettings` the first time and when the values changed after its last call, because `configure`
 * doesn't load the runtime. The settings start with the defaults of their properties in the engine's manifest.
 */
export function useSettings<Exports, Settings extends Record<string, Setting['default']>>(
    loadExports: () => Promise<Exports>,
    properties: { [Name in keyof Settings]: { default: Settings[Name] } },
    writeSettings: (exports: Exports, settings: Settings) => void,
) {
    const defaults = Object.entries(properties).map(([name, setting]) => [name, setting.default]);
    let settings: Settings = Object.fromEntries(defaults);
    // the settings that the runtime got last
    let usedSettings: Settings | undefined;

    return {
        configure(values: SettingValues) {
            settings = { ...settings, ...values };

            return ok(undefined);
        },
        async useExports(): Promise<Exports> {
            const exports = await loadExports();
            if (usedSettings !== settings) {
                writeSettings(exports, settings);
                usedSettings = settings;
            }

            return exports;
        },
    };
}
