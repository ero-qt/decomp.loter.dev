import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const glueName = 'unluac_wasm.js';

/**
 * Copies unluac-js's glue beside the decompiler's worker, because unluac-js imports the glue by a name that the bundler
 * doesn't follow.
 */
export default function copyIntoSite(siteFolder: string): void {
    cpSync(fileURLToPath(new URL(glueName, import.meta.resolve('unluac-js'))), join(siteFolder, glueName));
}
