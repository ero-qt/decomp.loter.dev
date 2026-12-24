import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("lua engine's JSON manifest names its view and the bytecode of Lua and LuaJIT that the engine claims by extension and magic", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'lua',
        name: 'Lua',
        extensions: ['.luac'],
        magics: ['1b4c7561', '1b4c4a'],
        views: [{ id: 'lua', title: 'Lua', extension: '.lua', language: 'lua' }],
        formats: 'Compiled Lua scripts',
    });
});
