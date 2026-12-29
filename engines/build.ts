import { engineIndexPath, formatManifestPath } from '#contract/manifest';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readSiteManifests } from './site-manifests';

const site = new URL('../artifacts/site/', import.meta.url);
// the engine's worker and the worker for the parts of a file, which only an engine with a part queue has
const workerNames = ['worker.ts', 'part-worker.ts'];
const ids = readSiteManifests().map(({ id }) => id).sort();

rmSync(new URL('engines/', site), { recursive: true, force: true });
for (const id of ids) {
    const source = new URL(`${id}/`, import.meta.url);
    const target = new URL(`engines/${id}/`, site);
    for (const workerPath of workerNames.map(name => fileURLToPath(new URL(name, source))).filter(existsSync)) {
        // splits each dynamic import into a chunk beside the worker because the worker then loads a large part, like
        // Vineflower, only on its first use
        await Bun.build({
            entrypoints: [workerPath],
            outdir: fileURLToPath(target),
            target: 'browser',
            format: 'esm',
            splitting: true,
            naming: { chunk: '[name]-[hash].[ext]' },
            minify: true,
            // keeps the machine's path to a package out of the site, which Bun writes for a package that reads
            // `__filename`
            define: { __filename: 'undefined' },
            throw: true,
        });
    }

    // lets an engine add files that it builds by itself, like the .NET runtime and assemblies
    if (existsSync(new URL('build.ts', source))) {
        const { default: buildIntoSite } = await import(fileURLToPath(new URL('build.ts', source)));
        if (typeof buildIntoSite !== 'function') {
            throw new Error(`engines/${id}/build.ts doesn't have a default export that builds into the site`);
        }

        await buildIntoSite(fileURLToPath(target));
    }

    cpSync(new URL('manifest.json', source), new URL(formatManifestPath(id), site));
}

await Bun.write(new URL(engineIndexPath, site), JSON.stringify(ids));
