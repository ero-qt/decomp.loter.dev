import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStamped, findTool, requireTool } from '../../shared/testing';

const source = fileURLToPath(new URL('src/shapes.wat', import.meta.url));
const script = fileURLToPath(import.meta.url);

/** The folder that the tests build the fixture's modules into. */
export const fixtureFolder = fileURLToPath(new URL('../../../artifacts/wasm-fixture/', import.meta.url));

// module -> the flags of its build, where `--debug-names` writes the name section from the source's `$` names
const modules: Record<string, string[]> = {
    'shapes.wasm': ['--debug-names'],
    'shapes-unnamed.wasm': [],
};

/** Finds WABT's `wat2wasm` in the folder of `WASM_WABT`, else on the PATH, or throws what to install. */
export function requireWat2wasm(): string {
    return requireTool(['wat2wasm'], "WABT's wat2wasm", 'build the WebAssembly fixture with it', 'WASM_WABT');
}

function readVersion(wat2wasm: string): string {
    return Bun.spawnSync([wat2wasm, '--version']).stdout.toString().trim();
}

/** Builds a module from WAT with `wat2wasm` and the flags, or throws with the tool's output. */
export function buildWasm(wat2wasm: string, wat: string, output: string, flags: string[]): void {
    const { exitCode, stderr } = Bun.spawnSync([wat2wasm, ...flags, wat, '-o', output]);
    if (exitCode !== 0) {
        throw new Error(`wat2wasm failed for ${wat}: ${stderr.toString()}`);
    }
}

/**
 * Builds `shapes.wasm` with a name section and `shapes-unnamed.wasm` without one into the output folder, unless the
 * stamp of the last build matches the source, this script and `wat2wasm`. Keeps the modules of any `wat2wasm` without
 * one. Renames each finished module into place, so a test never reads half a module.
 */
export async function buildFixture(output = fixtureFolder): Promise<string> {
    const wat2wasm = findTool(['wat2wasm'], 'WASM_WABT');

    await buildStamped({
        folder: output,
        inputs: [source, script],
        toolVersion: wat2wasm === undefined ? undefined : readVersion(wat2wasm),
        outputs: Object.keys(modules),
        async build() {
            const tool = wat2wasm ?? requireWat2wasm();
            for (const [name, flags] of Object.entries(modules)) {
                buildWasm(tool, source, join(output, `${name}.part`), flags);
                renameSync(join(output, `${name}.part`), join(output, name));
            }
        },
    });

    return output;
}
