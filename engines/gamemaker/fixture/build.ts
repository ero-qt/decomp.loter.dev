import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseOptions, runSdk } from '../../shared/dotnet/publish';
import { buildStamped, findTool } from '../../shared/testing';
import { readVendorCommits } from '../build';

const fixtureFolder = fileURLToPath(new URL('.', import.meta.url));
// runs the SDK from the engine's folder because its global.json picks the SDK there
const engineFolder = fileURLToPath(new URL('../', import.meta.url));
const builder = fileURLToPath(new URL('../../../artifacts/gamemaker/bin/GameBuilder/release/GameBuilder.dll', import.meta.url));

/** The file names of the fixture's games. */
export const gameNames = [
    'studio1.win',
    'studio20.win',
    'studio22.win',
    'studio2.win',
    'studio2022.win',
    'studio2023.win',
    'studio2024.win',
    'native.win',
];

function listSources(): string[] {
    return readdirSync(fixtureFolder, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name));
}

// builds the games into a folder beside them and renames each into place, because a test file that reads a game then
// never sees half of it
function buildGames(output: string) {
    const buildFolder = join(output, 'build');
    rmSync(buildFolder, { recursive: true, force: true });
    mkdirSync(buildFolder, { recursive: true });

    runSdk(engineFolder, ['build', join(fixtureFolder, 'builder'), ...releaseOptions]);
    runSdk(engineFolder, ['exec', builder, join(fixtureFolder, 'src'), buildFolder]);

    for (const name of gameNames) {
        renameSync(join(buildFolder, name), join(output, name));
    }
    rmSync(buildFolder, { recursive: true, force: true });
}

/**
 * Builds the games into the output folder from the fixture's GML with UndertaleModLib's compiler, unless the stamp of
 * their build matches the sources, the submodule's commits and the SDK. Keeps the games that are there when the SDK is
 * missing.
 */
export async function buildFixture(output: string): Promise<void> {
    await buildStamped({
        folder: output,
        inputs: [...listSources(), join(engineFolder, 'Directory.Build.props'), join(engineFolder, 'global.json')],
        toolVersion: findTool(['dotnet']) && `${runSdk(engineFolder, ['--version'])}\n${readVendorCommits()}`,
        outputs: gameNames,
        async build() {
            buildGames(output);
        },
    });
}
