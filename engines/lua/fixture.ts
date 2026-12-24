import type { Fixture } from '#contract/conformance';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture/build';
import manifest from './manifest.json' with { type: 'json' };

/** The folder that the tests build the fixture's files into. */
export const fixtureFolder = fileURLToPath(new URL('../../artifacts/lua-fixture/', import.meta.url));

async function readCompiled(name: string): Promise<File> {
    return new File([await Bun.file(join(fixtureFolder, name)).bytes()], name);
}

await buildFixture(fixtureFolder);

/** The bytecode of `shapes.lua` from each compiler, with debug information unless it's stripped. */
export const files = {
    lua51: await readCompiled('shapes.luac'),
    lua51Stripped: await readCompiled('shapes-stripped.luac'),
    lua54: await readCompiled('shapes-5.4.luac'),
    luajit: await readCompiled('shapes-jit.luac'),
    luajitStripped: await readCompiled('shapes-jit-stripped.luac'),
};

/** The Lua 5.1 bytecode fixture with debug information. */
export const fixture = {
    manifest,
    file: files.lua51,
    // the start of the bytecode, which ends in the middle of a function
    broken: new File([files.lua51.slice(0, 200)], 'broken.luac'),
    foreign: new File(['return 1\n'], 'shapes.lua'),
    symbol: 'shapes.lua',
    string: 'héllo ✓',
} satisfies Fixture;
