import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A file in a bundle, with its path below the folder that the bundle's files go into. */
export interface BundledFile {
    path: string;
    bytes: Uint8Array;
}

// matches the tables of DLLs' exports by ordinal and Windows' types, which only a Windows program needs
const windowsDatabases = /^rizin\/(format\/dll\/|types\/.*windows)/;
// matches AVR's registers and the tables of 16-bit DLLs, whose names have capital letters, which the engine never
// reads, because the PE loader looks a DLL's table up by the DLL's lowercase name
const unusedDatabases = /^rizin\/(format\/dll\/[^/]*[A-Z]|reg\/avr-)/;

/**
 * Packs files into one bundle, which the worker fetches with one request. The bundle starts with a line with a JSON
 * list of each file's path and size and goes on with the files' bytes in the list's order. JSON doesn't write a line
 * break inside the list.
 */
export function packBundle(files: BundledFile[]): Buffer {
    const list = JSON.stringify(files.map(({ path, bytes }) => [path, bytes.length]));

    return Buffer.concat([Buffer.from(`${list}\n`), ...files.map(file => file.bytes)]);
}

/**
 * Packs the Windows databases that the output's `share/files.txt` lists into `share/windows.bundle`, which the worker
 * only fetches for a PE file, and the other databases into `share/common.bundle`. Leaves out the databases that the
 * engine never reads, and removes the files and the list.
 */
export function bundleShare(output: string): void {
    const share = join(output, 'share');
    const paths = readFileSync(join(share, 'files.txt'), 'utf8').split('\n').filter(path => path && !unusedDatabases.test(path));
    const files = paths.map(path => ({ path, bytes: readFileSync(join(share, path)) }));

    writeFileSync(join(share, 'common.bundle'), packBundle(files.filter(file => !windowsDatabases.test(file.path))));
    writeFileSync(join(share, 'windows.bundle'), packBundle(files.filter(file => windowsDatabases.test(file.path))));
    rmSync(join(share, 'rizin'), { recursive: true });
    rmSync(join(share, 'files.txt'));
}
