import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("lua engine's JSON manifest names its view, the extensions of scripts and LÖVE games and the magics of Lua and LuaJIT", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'lua',
        name: 'Lua',
        extensions: ['.luac', '.love'],
        magics: ['1b4c7561', '1b4c4a'],
        views: [{ id: 'lua', title: 'Lua', extension: '.lua', language: 'lua' }],
        formats: 'Lua scripts and LÖVE games',
        memoryLimitBytes: 1073741824,
    });
});
