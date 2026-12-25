import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("gamemaker engine's JSON manifest has the GML view, each platform's extension, the magic FORM and tabs with the row above", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'gamemaker',
        name: 'GameMaker',
        extensions: ['.win', '.unx', '.ios', '.droid'],
        magics: ['464f524d'],
        views: [{ id: 'gml', title: 'GML', extension: '.gml', language: 'gml' }],
        showsParentOnTabs: true,
        formats: 'GameMaker games',
        memoryLimitBytes: 1073741824,
    });
});
