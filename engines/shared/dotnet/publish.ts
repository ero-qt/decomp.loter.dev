import { cpSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { buildStamped } from '../stamp';

// keeps the SDK from calling Microsoft and from printing its welcome text
const sdkEnvironment = { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };

/**
 * The options of a release build, which leave out the build server and the reused MSBuild nodes because the host has
 * little memory.
 */
export const releaseOptions = ['-c', 'Release', '--disable-build-servers', '-nodeReuse:false', '-maxcpucount:1'];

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
 * Returns the functions and the folder that an engine's `build.ts` exports to publish the C# project in the engine
 * folder's `src` into `artifacts/<engine>`. Finds the assets file of the restore in `obj/<assemblyName>`, like
 * `obj/Decomp.Dotnet`.
 */
export function defineEngineBuild(engineFolder: string, assemblyName: string, readVendorCommits?: () => string) {
    const projectFolder = join(engineFolder, 'src');
    // the folder that the engine's `Directory.Build.props` puts `obj`, `bin` and the publish into
    const outputFolder = join(engineFolder, '../../artifacts', basename(engineFolder));
    const publishFolder = join(outputFolder, 'publish');
    const frameworkFolder = join(publishFolder, 'wwwroot', '_framework');

    const sources = readdirSync(projectFolder, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name));
    const buildFiles = ['Directory.Build.props', 'global.json', 'build.ts', '../shared/dotnet/publish.ts', '../shared/stamp.ts'];

    async function publishEngine(): Promise<void> {
        await buildStamped({
            folder: outputFolder,
            inputs: [...sources, ...buildFiles.map(path => join(engineFolder, path))],
            toolVersion: [runSdk(engineFolder, ['--version']), ...(readVendorCommits ? [readVendorCommits()] : [])].join('\n'),
            outputs: ['publish/wwwroot/_framework/dotnet.js'],
            async build() {
                // removes the old files first because a file that the project stopped making then doesn't stay
                rmSync(publishFolder, { recursive: true, force: true });

                runSdk(engineFolder, ['publish', projectFolder, '-o', publishFolder, ...releaseOptions]);
            },
        });
    }

    return {
        /** The published folder with `dotnet.js`, the runtime and the assemblies, which the worker loads. */
        frameworkFolder,

        /**
         * Publishes the engine's C# project for the browser, unless the stamp of the last publish matches the sources,
         * the build's files, the submodules' commits and the SDK.
         */
        publishEngine,

        /**
         * Publishes the engine when its stamp is stale and copies the runtime, the assemblies and the runtime's notices
         * into the engine's folder of the site.
         */
        async copyIntoSite(siteFolder: string): Promise<void> {
            const assetsFile = join(outputFolder, 'obj', assemblyName, 'project.assets.json');

            await publishEngine();
            cpSync(frameworkFolder, join(siteFolder, '_framework'), { recursive: true });
            cpSync(join(await findRuntimePack(assetsFile), 'THIRD-PARTY-NOTICES.TXT'), join(siteFolder, 'THIRD-PARTY-NOTICES.TXT'));
        },
    };
}
