import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import { decompileLimitMs } from './files';
import manifest from './manifest.json' with { type: 'json' };

test("lua engine's JSON manifest names its view, the extensions of scripts and LÖVE games and the magics of Lua and LuaJIT", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'lua',
        name: 'Lua',
        extensions: ['.luac', '.love'],
        magics: ['1b4c7561', '1b4c4a'],
        views: [{ id: 'lua', title: 'Lua', extension: '.lua', language: 'lua' }],
        formats: 'Lua scripts and LÖVE games',
        timeLimitMs: 150000,
        repliesDuringReads: true,
    });
});

test('lua engine gives a file longer than the decompiler may take for 1 script', () => {
    // leaves time to load the decompiler because the limit of a script only starts after that
    expect(manifest.timeLimitMs).toBeGreaterThanOrEqual(decompileLimitMs + 10000);
});
