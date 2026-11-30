import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import copyIntoSite from './build';
import { listModuleInputs } from './build/link';

const engineFolder = fileURLToPath(new URL('.', import.meta.url));
const siteFolder = fileURLToPath(new URL('../../artifacts/native-test/site/', import.meta.url));
const prebuiltFolder = fileURLToPath(new URL('../../artifacts/native-test/prebuilt/', import.meta.url));
// gives a host's first build up to an hour, because the hook builds the module when its stamp is stale
const buildTimeoutMs = 60 * 60 * 1000;
const prebuiltFiles = ['rizin.mjs', 'rizin.wasm', 'share/common.bundle', 'sleigh/specs.bundle', 'COPYING', 'COPYING.LESSER', 'submodules.txt'];

function readModuleFolder(): string {
    return JSON.parse(readFileSync(join(siteFolder, 'module.json'), 'utf8')).folder;
}

// writes each file of a module that another job built into NATIVE_MODULE's folder, with its own name as its text
function writePrebuiltModule() {
    rmSync(prebuiltFolder, { recursive: true, force: true });
    for (const file of prebuiltFiles) {
        mkdirSync(dirname(join(prebuiltFolder, file)), { recursive: true });
        writeFileSync(join(prebuiltFolder, file), `prebuilt ${file}`);
    }
}

// copies the module in NATIVE_MODULE's folder into a new site and returns the module's folder in the site
async function copyPrebuiltModule(): Promise<string> {
    rmSync(siteFolder, { recursive: true, force: true });
    process.env.NATIVE_MODULE = prebuiltFolder;
    try {
        await copyIntoSite(siteFolder);
    } finally {
        delete process.env.NATIVE_MODULE;
    }

    return readModuleFolder();
}

test('site serves the versions, glue, build scripts and submodule commits of the native engine', async () => {
    rmSync(siteFolder, { recursive: true, force: true });

    await copyIntoSite(siteFolder);
    const sourceFolder = join(siteFolder, 'source');
    const inputs = listModuleInputs();

    expect(inputs.length).toBeGreaterThan(20);
    for (const path of inputs) {
        expect(readFileSync(join(sourceFolder, relative(engineFolder, path)))).toEqual(readFileSync(path));
    }
    const folder = readModuleFolder();
    const served = [
        `${folder}/rizin.mjs`,
        `${folder}/rizin.wasm`,
        `${folder}/share/common.bundle`,
        `${folder}/share/windows.bundle`,
        `${folder}/sleigh/specs.bundle`,
        'source/COPYING',
        'source/COPYING.LESSER',
        'source/readme.md',
        'source/submodules.txt',
    ];
    for (const path of served) {
        expect(existsSync(join(siteFolder, path))).toBe(true);
    }
    expect(readFileSync(join(sourceFolder, 'readme.md'), 'utf8')).toContain('https://github.com/ero-qt/decomp.loter.dev');
    expect(readFileSync(join(sourceFolder, 'submodules.txt'), 'utf8')).toContain('engines/native/vendor/rizin https://github.com/ero-qt/rizin/tree/');
}, buildTimeoutMs);

test("the hook copies the module in NATIVE_MODULE's folder without a build, like a module that another job built", async () => {
    writePrebuiltModule();

    const folder = await copyPrebuiltModule();

    expect(folder).toMatch(/^module-[0-9a-f]{8}$/);
    expect(readFileSync(join(siteFolder, folder, 'rizin.wasm'), 'utf8')).toBe('prebuilt rizin.wasm');
    expect(readFileSync(join(siteFolder, folder, 'sleigh', 'specs.bundle'), 'utf8')).toBe('prebuilt sleigh/specs.bundle');
    expect(readFileSync(join(siteFolder, 'source', 'COPYING.LESSER'), 'utf8')).toBe('prebuilt COPYING.LESSER');
}, buildTimeoutMs);

test("the module's folder keeps its name for the same module and gets a new one when a file of the module changes", async () => {
    writePrebuiltModule();
    const first = await copyPrebuiltModule();
    const second = await copyPrebuiltModule();

    writeFileSync(join(prebuiltFolder, 'sleigh', 'specs.bundle'), 'modified sleigh/specs.bundle');
    const changed = await copyPrebuiltModule();

    expect(second).toBe(first);
    expect(changed).not.toBe(first);
});
