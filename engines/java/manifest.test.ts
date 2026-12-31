import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("java engine's JSON manifest names its views, the files that the engine claims and a cancel limit that lets a decompile finish", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'java',
        name: 'Java',
        extensions: ['.class', '.jar', '.war'],
        magics: ['cafebabe', '504b0304'],
        views: [
            { id: 'java', title: 'Java', extension: '.java', language: 'java' },
            { id: 'bytecode', title: 'Bytecode', extension: '.bytecode', language: 'bytecode' },
        ],
        hasLinkedFiles: true,
        cancelLimitMs: 10000,
        formats: 'Java classes and archives',
        settings: {
            id: 'java',
            title: 'Java',
            properties: {
                hideEmptySuper: { type: 'boolean', default: true, description: 'Hide empty super() calls.' },
                lineLength: { type: 'integer', default: 160, description: 'The line length that the decompiler aims for.' },
            },
        },
    });
});
