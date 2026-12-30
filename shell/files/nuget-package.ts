import { nameCollator } from '#contract/rows';
import { openZip } from '../../engines/shared/zip';
import type { PickedFile } from './picking';

/** The assemblies of a package for 1 target framework. */
export interface PackageFolder {
    /** The target framework, like `net6.0`, or an empty text for assemblies outside a target framework's folder. */
    framework: string;
    /** Reads the folder's assemblies and leaves out an assembly that can't be read so the others still open. */
    read(): Promise<PickedFile[]>;
}

// the .NET engine doesn't open a larger file
const maxAssemblyBytes = 256 * 1024 * 1024;

const assemblyExtensions = ['.dll', '.exe', '.winmd'];
// the frameworks before .NET 5, newest first
const olderFrameworks = ['netcoreapp', 'netstandard', 'net'];

/** Checks whether a file's name ends with `.nupkg`. */
export function isPackage(file: File): boolean {
    return file.name.toLowerCase().endsWith('.nupkg');
}

// decodes an entry's name because NuGet percent-encodes the names in a package, like `portable-net45%2Bwin8`
function decodeName(name: string): string {
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

// returns the place of a target framework's family in the newest-first order and the framework's version
function readFramework(framework: string): { family: number; version: string } {
    const [, name, digits] = /^(netcoreapp|netstandard|net)(\d[\d.]*)/.exec(framework.toLowerCase()) ?? [];
    if (!name) {
        return { family: olderFrameworks.length + 1, version: framework };
    }

    // splits the digits of a version without dots because `net472` is version 4.7.2
    const version = digits.includes('.') ? digits : [...digits].join('.');
    const isNet5OrLater = name === 'net' && parseInt(version) >= 5;

    return { family: isNet5OrLater ? 0 : olderFrameworks.indexOf(name) + 1, version };
}

function compareFrameworks(first: string, second: string): number {
    const { family: firstFamily, version: firstVersion } = readFramework(first);
    const { family: secondFamily, version: secondVersion } = readFramework(second);

    return firstFamily - secondFamily || nameCollator.compare(secondVersion, firstVersion) || nameCollator.compare(first, second);
}

/**
 * Finds the folders with assemblies in a NuGet package, with the newest target framework first. Returns 1 folder with
 * all the package's assemblies for a package without assemblies in `lib`, like a tool.
 */
export async function readPackage(file: File): Promise<PackageFolder[]> {
    const zip = openZip(await file.bytes(), maxAssemblyBytes);
    const assemblies = zip.names
        .map(name => ({ name, parts: decodeName(name).split('/') }))
        .filter(({ parts }) => assemblyExtensions.some(extension => parts.at(-1)!.toLowerCase().endsWith(extension)));

    // leaves out the deeper files in `lib`, like the satellite assembly `lib/net6.0/de/Example.resources.dll`
    const libraries = assemblies.filter(({ parts }) => parts[0].toLowerCase() === 'lib' && parts.length <= 3);
    const folders = libraries.length > 0
        ? Map.groupBy(libraries, ({ parts }) => (parts.length === 3 ? parts[1] : ''))
        : Map.groupBy(assemblies, () => '');

    return [...folders]
        .toSorted(([first], [second]) => compareFrameworks(first, second))
        .map(([framework, entries]) => ({
            framework,
            read: async () => {
                const reads = entries.map(async ({ name, parts }) => {
                    const bytes = (await zip.read(name)) as Uint8Array<ArrayBuffer>;

                    return [{ path: [file.name, ...parts].join('/'), file: new File([bytes], parts.at(-1)!) }];
                });

                return (await Promise.all(reads.map(read => read.catch(() => [])))).flat();
            },
        }));
}
