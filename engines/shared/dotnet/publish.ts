import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildStamped } from '../stamp';

// keeps the SDK from calling Microsoft and from printing its welcome text
const sdkEnvironment = { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };

/**
 * The options of a release build, which leave out the build server and the reused MSBuild nodes because the host has
 * little memory.
 */
export const releaseOptions = ['-c', 'Release', '--disable-build-servers', '-nodeReuse:false', '-maxcpucount:1'];

/** A C# project that runs in the browser, which `publishProject` publishes. */
export interface DotnetProject {
    /** The folder of the project's `.csproj` file. */
    projectFolder: string;
    /** The folder whose `global.json` picks the SDK. */
    sdkFolder: string;
    /** The folder that the project's `Directory.Build.props` puts `obj`, `bin` and the publish into. */
    outputFolder: string;
    /** The paths of the files that the publish comes from, like the sources and the build's scripts. */
    inputs: string[];
    /** Returns the commits of the submodules that the project compiles, which the stamp includes. */
    readVendorCommits?: () => string;
}

/**
 * Runs `dotnet` with the arguments in the folder whose `global.json` picks the SDK and returns the output. Throws when
 * the SDK is missing or the command fails.
 */
export function runSdk(sdkFolder: string, args: string[]): string {
    const dotnet = Bun.which('dotnet');
    if (!dotnet) {
        throw new Error('Install the .NET SDK 11 because the build compiles C# with it.');
    }

    const { exitCode, stdout, stderr } = Bun.spawnSync([dotnet, ...args], { cwd: sdkFolder, env: sdkEnvironment });
    if (exitCode !== 0) {
        throw new Error(`dotnet ${args[0]} failed: ${stdout.toString()}${stderr.toString()}`);
    }

    return stdout.toString().trim();
}

/** Returns the published folder with `dotnet.js`, the runtime and the assemblies, which a worker loads. */
export function findFrameworkFolder({ outputFolder }: DotnetProject): string {
    return join(outputFolder, 'publish', 'wwwroot', '_framework');
}

/**
 * Publishes the project for the browser into the output folder's `publish`, unless the stamp of the last publish
 * matches the inputs, the SDK and the submodules' commits, and returns the framework folder.
 */
export async function publishProject(project: DotnetProject): Promise<string> {
    const { projectFolder, sdkFolder, outputFolder, inputs, readVendorCommits } = project;
    const publishFolder = join(outputFolder, 'publish');

    await buildStamped({
        folder: outputFolder,
        inputs,
        toolVersion: [runSdk(sdkFolder, ['--version']), ...(readVendorCommits ? [readVendorCommits()] : [])].join('\n'),
        outputs: ['publish/wwwroot/_framework/dotnet.js'],
        async build() {
            // removes the old files first because a file that the project stopped making then doesn't stay
            rmSync(publishFolder, { recursive: true, force: true });

            runSdk(sdkFolder, ['publish', projectFolder, '-o', publishFolder, ...releaseOptions]);
        },
    });

    return findFrameworkFolder(project);
}

// finds the runtime pack that the publish took its runtime from, in the NuGet folder that the restore used
async function findRuntimePack(assetsFile: string): Promise<string> {
    const assets = await Bun.file(assetsFile).json();
    const [packageFolder] = Object.keys(assets.packageFolders);
    const [framework] = Object.values<{ downloadDependencies: { name: string; version: string }[] }>(assets.project.frameworks);
    const pack = framework.downloadDependencies.find(dependency => dependency.name.startsWith('Microsoft.NETCore.App.Runtime.'));
    if (!pack) {
        throw new Error(`the restore in ${assetsFile} doesn't list a runtime pack`);
    }

    // takes the version out of a range like `[11.0.0, 11.0.0]`
    const version = pack.version.replace(/^\[([^,]+),.*$/, '$1');

    return join(packageFolder, pack.name.toLowerCase(), version);
}

/**
 * Publishes the project when its stamp is stale and copies the runtime, the assemblies and the runtime's notices into
 * a folder of the site. The project's restore wrote the assets file, like `obj/<project>/project.assets.json`.
 */
export async function copyFramework(project: DotnetProject, assetsFile: string, siteFolder: string): Promise<void> {
    cpSync(await publishProject(project), join(siteFolder, '_framework'), { recursive: true });
    cpSync(join(await findRuntimePack(assetsFile), 'THIRD-PARTY-NOTICES.TXT'), join(siteFolder, 'THIRD-PARTY-NOTICES.TXT'));
}
