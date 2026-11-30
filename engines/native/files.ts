import type { BundledFile } from './build/bundles';
import type { ModuleFileSystem, NativeModule } from './module';

// the byte that ends a bundle's list of files
const listEnd = '\n'.charCodeAt(0);

/** A file in the module's file system, with the function that takes it out again. */
export interface MountedFile {
    path: string;
    unmount(): void;
}

/** Puts a Blob into a new folder of the module's file system under a name. */
export type MountFile = (fs: ModuleFileSystem, folder: string, name: string, file: Blob) => Promise<MountedFile>;

/** Writes a Blob's bytes into the module's memory, for Bun, which can't read a Blob in place like a worker. */
export async function mountInMemory(fs: ModuleFileSystem, folder: string, name: string, file: Blob): Promise<MountedFile> {
    const path = `${folder}/${name}`;
    fs.mkdirTree(folder);
    fs.writeFile(path, await file.bytes());

    return {
        path,
        unmount() {
            fs.unlink(path);
            fs.rmdir(folder);
        },
    };
}

/**
 * Mounts a Blob into the module's file system with Emscripten's WORKERFS, which only reads the parts of the Blob that
 * Rizin reads, so a large file isn't copied into the module's memory.
 */
export async function mountInWorker(fs: ModuleFileSystem, folder: string, name: string, file: Blob): Promise<MountedFile> {
    fs.mkdirTree(folder);
    fs.mount(fs.filesystems.WORKERFS, { blobs: [{ name, data: file }] }, folder);

    return {
        path: `${folder}/${name}`,
        unmount() {
            fs.unmount(folder);
            fs.rmdir(folder);
        },
    };
}

/** Unpacks a bundle's files, which `packBundle` in `build/bundles.ts` packed, as views into the bundle's bytes. */
export function unpackBundle(bundle: Uint8Array): BundledFile[] {
    const end = bundle.indexOf(listEnd);
    const list: [string, number][] = JSON.parse(new TextDecoder().decode(bundle.subarray(0, end)));

    let offset = end + 1;
    return list.map(([path, size]) => {
        const bytes = bundle.subarray(offset, offset + size);
        offset += size;

        return { path, bytes };
    });
}

/**
 * Writes the type, calling convention and format databases in a bundle, like `share/common.bundle`, into the module's
 * file system below `/usr/local/share`, where Rizin's build looks for them. Rizin reads them when it loads a binary.
 */
export async function writeShareBundle(module: NativeModule, name: 'common' | 'windows'): Promise<void> {
    for (const { path, bytes } of unpackBundle(await module.fetchFile(`share/${name}.bundle`))) {
        const target = `/usr/local/share/${path}`;
        module.fs.mkdirTree(target.slice(0, target.lastIndexOf('/')));
        module.fs.writeFile(target, bytes);
    }
}
