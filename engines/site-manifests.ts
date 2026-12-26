import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { type Manifest, readManifest } from '../contract/manifest.ts';

/**
 * Reads the manifests of the site's engines from the engines' folder and throws for a manifest whose id isn't its
 * folder's name. Skips an engine's folder without a manifest because the site only lists an engine once it's whole.
 * Also skips the fake engine because only the tests use it, which serve it by themselves.
 */
export function readSiteManifests(enginesFolder = import.meta.dirname): Manifest[] {
    return readdirSync(enginesFolder).flatMap(name => {
        const path = `${enginesFolder}/${name}/manifest.json`;
        if (name === 'fake' || !existsSync(path)) {
            return [];
        }

        const manifest = readManifest(JSON.parse(readFileSync(path, 'utf8')));
        if (manifest.id !== name) {
            throw new Error(`the manifest in engines/${name} has the id '${manifest.id}'`);
        }

        return [manifest];
    });
}
