import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture/build';

/** The folder that the tests build the fixture's games into. */
export const fixtureFolder = fileURLToPath(new URL('../../artifacts/gamemaker-fixture/', import.meta.url));

async function readGame(name: string): Promise<File> {
    return new File([await Bun.file(join(fixtureFolder, name)).bytes()], name);
}

await buildFixture(fixtureFolder);

/** The games of the fixture. */
export const games = {
    /** A game like GameMaker: Studio 1.4 writes, with bytecode 16. */
    studio1: await readGame('studio1.win'),
    /** A game like GameMaker Studio 2.3 writes, whose scripts declare functions. */
    studio2: await readGame('studio2.win'),
    /** A game like YoYo Compiler writes, without bytecode because its code is native. */
    native: await readGame('native.win'),
};
