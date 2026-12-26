import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("wasm engine's JSON manifest names its view and the modules that the engine claims by extension and magic", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'wasm',
        name: 'WebAssembly',
        extensions: ['.wasm'],
        magics: ['0061736d'],
        views: [{ id: 'wat', title: 'WAT', extension: '.wat', language: 'wat' }],
        formats: 'WebAssembly modules',
    });
});
