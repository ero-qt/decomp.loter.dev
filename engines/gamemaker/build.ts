import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyFramework, type DotnetProject, findFrameworkFolder, publishProject } from '../shared/dotnet/publish';

const engineFolder = fileURLToPath(new URL('.', import.meta.url));
const outputFolder = fileURLToPath(new URL('../../artifacts/gamemaker/', import.meta.url));
const sources = readdirSync(join(engineFolder, 'src'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name));
const buildFiles = ['Directory.Build.props', 'global.json', 'build.ts', '../shared/dotnet/publish.ts', '../shared/stamp.ts'];

/**
 * Returns the commits of the submodule UndertaleModTool and of Underanalyzer inside it, 1 per line, for the stamps of
 * the builds that compile them. Throws when one of them isn't checked out.
 */
export function readVendorCommits(): string {
    const { stdout } = Bun.spawnSync(['git', 'submodule', 'status', '--recursive', '--', 'vendor'], { cwd: engineFolder });
    const lines = stdout.toString().split('\n').filter(line => line !== '');
    if (lines.length === 0 || lines.some(line => line.startsWith('-'))) {
        throw new Error('Run `git submodule update --init --recursive`, because the GameMaker engine compiles the submodule UndertaleModTool.');
    }

    // takes the commit out of a line like ` 03c7048… vendor/UndertaleModTool (0.9.2.0)`
    return lines.map(line => line.slice(1).split(' ')[0]).join('\n');
}

const project: DotnetProject = {
    projectFolder: join(engineFolder, 'src'),
    sdkFolder: engineFolder,
    outputFolder,
    inputs: [...sources, ...buildFiles.map(path => join(engineFolder, path))],
    readVendorCommits,
};

/** The published folder with `dotnet.js`, the runtime and the assemblies, which the worker loads. */
export const frameworkFolder = findFrameworkFolder(project);

/**
 * Publishes the engine's C# project for the browser into `artifacts/gamemaker/publish`, unless the stamp of the last
 * publish matches the sources, the build's files, the submodule's commits and the SDK.
 */
export async function publishEngine(): Promise<void> {
    await publishProject(project);
}

/**
 * Publishes the engine when its stamp is stale and copies the runtime, the assemblies and the runtime's notices into
 * the engine's folder of the site.
 */
export default async function copyIntoSite(siteFolder: string): Promise<void> {
    await copyFramework(project, join(outputFolder, 'obj', 'Decomp.GameMaker', 'project.assets.json'), siteFolder);
}
