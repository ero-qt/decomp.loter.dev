import { expect, test } from 'bun:test';
import { type ZipEntry, zipFile } from '../../engines/shared/zip-testing';
import { isPackage, type PackageFolder, readPackage } from './nuget-package';

// makes a package whose entries each have their own name as their bytes
function packFiles(...names: string[]): File {
    return packEntries(...names.map(name => ({ name, bytes: new TextEncoder().encode(name) })));
}

function packEntries(...entries: ZipEntry[]): File {
    return new File([zipFile(entries)], 'example.1.0.0.nupkg');
}

// reads each folder's framework with the paths of the folder's assemblies
function readPaths(folders: PackageFolder[]): Promise<[string, string[]][]> {
    return Promise.all(folders.map(async folder => [folder.framework, (await folder.read()).map(({ path }) => path)]));
}

test('isPackage only accepts the .nupkg extension, in any case', () => {
    const names = ['example.nupkg', 'EXAMPLE.1.0.0.NuPkg', 'example.snupkg', 'example.nupkg.zip', 'nupkg'];

    expect(names.filter(name => isPackage(new File([], name)))).toEqual(['example.nupkg', 'EXAMPLE.1.0.0.NuPkg']);
});

test("readPackage gives the folders of a package's target frameworks newest first", async () => {
    const frameworks = [
        'net20',
        'net45',
        'net472',
        'net48',
        'net5.0',
        'net6.0',
        'net6.0-windows7.0',
        'net9.0',
        'net10.0',
        'netcoreapp3.1',
        'netstandard1.3',
        'netstandard2.0',
        'portable-net45%2Bwin8',
    ];

    const folders = await readPackage(packFiles(...frameworks.map(framework => `lib/${framework}/Example.dll`)));

    expect(folders.map(({ framework }) => framework)).toEqual([
        'net10.0',
        'net9.0',
        'net6.0',
        'net6.0-windows7.0',
        'net5.0',
        'netcoreapp3.1',
        'netstandard2.0',
        'netstandard1.3',
        'net48',
        'net472',
        'net45',
        'net20',
        'portable-net45+win8',
    ]);
});

test("read gives only the assemblies directly in the picked framework's folder", async () => {
    const folders = await readPackage(packFiles(
        'example.nuspec',
        'lib/net6.0/Example.dll',
        'lib/net6.0/Example.xml',
        'lib/net6.0/Tool.exe',
        'lib/net6.0/Types.winmd',
        'lib/net6.0/de/Example.resources.dll',
        'lib/net8.0/Example.dll',
    ));

    const pickedFiles = await folders.find(({ framework }) => framework === 'net6.0')?.read();
    const files = pickedFiles && (await Promise.all(pickedFiles.map(async ({ path, file }) => [path, file.name, await file.text()])));

    expect(files).toEqual([
        ['example.1.0.0.nupkg/lib/net6.0/Example.dll', 'Example.dll', 'lib/net6.0/Example.dll'],
        ['example.1.0.0.nupkg/lib/net6.0/Tool.exe', 'Tool.exe', 'lib/net6.0/Tool.exe'],
        ['example.1.0.0.nupkg/lib/net6.0/Types.winmd', 'Types.winmd', 'lib/net6.0/Types.winmd'],
    ]);
});

test('a package without assemblies in lib gives 1 folder with all its assemblies', async () => {
    const folders = await readPackage(packFiles(
        'example.nuspec',
        'lib/net6.0/_._',
        'runtimes/win-x64/lib/net6.0/Example.dll',
        'tools/net6.0/any/Tool.exe',
        'tools/net6.0/any/Tool.runtimeconfig.json',
    ));

    expect(await readPaths(folders)).toEqual([
        ['', ['example.1.0.0.nupkg/runtimes/win-x64/lib/net6.0/Example.dll', 'example.1.0.0.nupkg/tools/net6.0/any/Tool.exe']],
    ]);
});

test('assemblies directly in lib are the last folder and have an empty framework', async () => {
    const folders = await readPackage(packFiles('lib/Example.dll', 'lib/net20/Example.dll', 'lib/sl5/Example.dll'));

    expect(await readPaths(folders)).toEqual([
        ['net20', ['example.1.0.0.nupkg/lib/net20/Example.dll']],
        ['sl5', ['example.1.0.0.nupkg/lib/sl5/Example.dll']],
        ['', ['example.1.0.0.nupkg/lib/Example.dll']],
    ]);
});

test('readPackage finds lib and the extensions in any case', async () => {
    const folders = await readPackage(packFiles('Lib/net45/Example.DLL', 'Lib/net40/Example.Dll', 'tools/Tool.exe'));

    expect(await readPaths(folders)).toEqual([
        ['net45', ['example.1.0.0.nupkg/Lib/net45/Example.DLL']],
        ['net40', ['example.1.0.0.nupkg/Lib/net40/Example.Dll']],
    ]);
});

test("read finds the bytes of percent-encoded names and keeps a name that isn't valid encoding", async () => {
    const folders = await readPackage(packFiles('lib/portable-net45%2Bwin8/My%20Example.dll', 'lib/net45/100%.dll'));

    const files = (await Promise.all(folders.map(folder => folder.read()))).flat();

    expect(await Promise.all(files.map(async ({ path, file }) => [path, file.name, await file.text()]))).toEqual([
        ['example.1.0.0.nupkg/lib/net45/100%.dll', '100%.dll', 'lib/net45/100%.dll'],
        [
            'example.1.0.0.nupkg/lib/portable-net45+win8/My Example.dll',
            'My Example.dll',
            'lib/portable-net45%2Bwin8/My%20Example.dll',
        ],
    ]);
});

test("read leaves out an assembly that can't be read", async () => {
    const bytes = new Uint8Array(8);
    const folders = await readPackage(packEntries(
        { name: 'lib/net8.0/Damaged.dll', bytes, size: 9 },
        { name: 'lib/net8.0/Encrypted.dll', bytes, flags: 1 },
        { name: 'lib/net8.0/Example.dll', bytes },
        { name: 'lib/net8.0/Large.dll', bytes, size: 256 * 1024 * 1024 + 1 },
        { name: 'lib/net6.0/Damaged.dll', bytes, size: 9 },
    ));

    expect(await readPaths(folders)).toEqual([['net8.0', ['example.1.0.0.nupkg/lib/net8.0/Example.dll']], ['net6.0', []]]);
});

test('readPackage gives no folder for a package without assemblies', async () => {
    expect(await readPackage(packFiles())).toEqual([]);
    expect(await readPackage(packFiles('example.nuspec', 'lib/net6.0/_._', 'lib/net6.0/dll'))).toEqual([]);
});
