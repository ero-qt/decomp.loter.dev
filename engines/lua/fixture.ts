import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture/build';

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
