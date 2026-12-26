import { defineEngineBuild } from '../shared/dotnet/publish';

/**
 * Returns the commits of the submodule UndertaleModTool and of Underanalyzer inside it, 1 per line, for the stamps of
 * the builds that compile them. Throws when one of them isn't checked out.
 */
export function readVendorCommits(): string {
    const { stdout } = Bun.spawnSync(['git', 'submodule', 'status', '--recursive', '--', 'vendor'], { cwd: import.meta.dir });
    const lines = stdout.toString().split('\n').filter(line => line !== '');
    if (lines.length === 0 || lines.some(line => line.startsWith('-'))) {
        throw new Error('Run `git submodule update --init --recursive`, because the GameMaker engine compiles the submodule UndertaleModTool.');
    }

    // takes the commit out of a line like ` 03c7048… vendor/UndertaleModTool (0.9.2.0)`
    return lines.map(line => line.slice(1).split(' ')[0]).join('\n');
}

const { frameworkFolder, publishEngine, copyIntoSite } = defineEngineBuild(import.meta.dir, 'Decomp.GameMaker', readVendorCommits);

export { copyIntoSite as default, frameworkFolder, publishEngine };
