import { Glob } from 'bun';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';

const compress = promisify(brotliCompress);
// leaves out files below 1 KB, which compression barely shrinks
const minimumSize = 1024;
// keeps a copy only when the copy is at least a tenth smaller, because an already packed file, like a `.sla`, barely
// shrinks
const maximumRatio = 0.9;

/**
 * Writes a copy compressed with brotli's best quality beside each file of the folder, like `index.js.br`, for
 * host/htaccess to send to a browser that accepts brotli. The host itself only compresses with zstd and gzip, which
 * leave the files bigger. Skips the files below 1 KB and the files whose copy isn't at least a tenth smaller.
 */
export async function writeBrotliCopies(folder: string): Promise<void> {
    const paths = [...new Glob('**').scanSync({ cwd: folder, dot: true })].filter(path => !path.endsWith('.br'));

    await Promise.all(paths.map(async path => {
        const bytes = await Bun.file(join(folder, path)).bytes();
        if (bytes.length < minimumSize) {
            return;
        }

        const params = { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length };
        const copy = await compress(bytes, { params });
        if (copy.length <= bytes.length * maximumRatio) {
            await Bun.write(join(folder, `${path}.br`), copy);
        }
    }));
}

if (import.meta.main) {
    await writeBrotliCopies(fileURLToPath(new URL('../artifacts/site', import.meta.url)));
}
