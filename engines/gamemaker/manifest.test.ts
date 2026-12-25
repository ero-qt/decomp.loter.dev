import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("gamemaker engine's JSON manifest names the GML view, the extensions of each platform's game file and the magic FORM", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'gamemaker',
        name: 'GameMaker',
        extensions: ['.win', '.unx', '.ios', '.droid'],
        magics: ['464f524d'],
        views: [{ id: 'gml', title: 'GML', extension: '.gml', language: 'gml' }],
        formats: 'GameMaker games',
        memoryLimitBytes: 1073741824,
    });
});
