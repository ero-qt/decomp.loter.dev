import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("gamemaker engine's JSON manifest has the GML view, each platform's extension, the magic FORM, tabs with the row above and the settings", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'gamemaker',
        name: 'GameMaker',
        extensions: ['.win', '.unx', '.ios', '.droid'],
        magics: ['464f524d'],
        views: [{ id: 'gml', title: 'GML', extension: '.gml', language: 'gml' }],
        showsParentOnTabs: true,
        formats: 'GameMaker games',
        memoryLimitBytes: 1073741824,
        settings: {
            id: 'gamemaker',
            title: 'GameMaker',
            properties: {
                braceOnSameLine: { type: 'boolean', default: false, description: 'Put { on the same line.' },
                removeSingleLineBraces: { type: 'boolean', default: false, description: 'Leave out { } around single lines.' },
                enumDeclarations: { type: 'boolean', default: true, description: 'Declare the enums that a script uses.' },
                warnings: { type: 'boolean', default: true, description: "Write the decompiler's warnings as comments." },
            },
        },
    });
});
