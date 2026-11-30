import { Glob } from 'bun';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildModule, licenseFiles, listModuleInputs, moduleFolder, submodulesFile } from './build/link';

const engineFolder = fileURLToPath(new URL('.', import.meta.url));
const moduleFiles = ['rizin.mjs', 'rizin.wasm', 'share', 'sleigh'];
// keeps as many hex digits of the hash as host/htaccess looks for in the folder's name
const hashLength = 8;

/**
 * Copies the files that rebuild the module into `source`: the pinned versions, the glue, the build scripts, the links
 * to the submodules' commits, Rizin's license texts and a readme with the rebuild steps. Serving them meets the LGPL's
 * duty to give the source of the module's statically linked parts.
 */
function copySource(sourceFolder: string, builtFolder: string): void {
    for (const path of listModuleInputs()) {
        const target = join(sourceFolder, relative(engineFolder, path));
        mkdirSync(dirname(target), { recursive: true });
        cpSync(path, target);
    }

    for (const name of [...licenseFiles, submodulesFile]) {
        cpSync(join(builtFolder, name), join(sourceFolder, name));
    }

    cpSync(join(engineFolder, 'source-readme.md'), join(sourceFolder, 'readme.md'));
}

// hashes the path, size and bytes of each file below the folder, so the folder's name changes with any edit, new file
// or renamed file
function hashFolder(folder: string): string {
    const hash = createHash('sha256');
    for (const path of [...new Glob('**').scanSync({ cwd: folder, dot: true })].sort()) {
        const bytes = readFileSync(join(folder, path));
        hash.update(`${path}\0${bytes.length}\0`).update(bytes);
    }

    return hash.digest('hex');
}

/**
 * Returns the folder in NATIVE_MODULE, which has a module that another job of the CI built from the same commit, else
 * builds the module when its stamp is stale and returns the module's folder.
 */
export async function findBuiltFolder(): Promise<string> {
    if (process.env.NATIVE_MODULE) {
        return resolve(process.env.NATIVE_MODULE);
    }

    await buildModule();

    return moduleFolder;
}

/**
 * Copies the module with its databases and languages into a folder whose name has a hash of their files, and writes the
 * folder's name into `module.json`, where the worker finds it. Copies the module's source beside them and builds the
 * module first when it has to.
 */
export default async function copyIntoSite(siteFolder: string): Promise<void> {
    const builtFolder = await findBuiltFolder();
    const copiedFolder = join(siteFolder, 'module');

    for (const name of moduleFiles) {
        cpSync(join(builtFolder, name), join(copiedFolder, name), { recursive: true });
    }

    const folder = `module-${hashFolder(copiedFolder).slice(0, hashLength)}`;
    renameSync(copiedFolder, join(siteFolder, folder));
    await Bun.write(join(siteFolder, 'module.json'), JSON.stringify({ folder }));

    copySource(join(siteFolder, 'source'), builtFolder);
}
