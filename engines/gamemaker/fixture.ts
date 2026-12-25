import type { Fixture } from '#contract/conformance';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture } from './fixture/build';
import manifest from './manifest.json' with { type: 'json' };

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
    /** A game like GameMaker Studio 2.0 writes, with 2 textures. */
    studio20: await readGame('studio20.win'),
    /** A game like GameMaker Studio 2.2 writes, with 1 texture. */
    studio22: await readGame('studio22.win'),
    /** A game like GameMaker Studio 2.3 writes, whose scripts declare functions. */
    studio2: await readGame('studio2.win'),
    /** A game like GameMaker 2022.3 writes, whose version only shows in the texture chunk. */
    studio2022: await readGame('studio2022.win'),
    /** A game like GameMaker 2023.4 writes, whose code has template strings. */
    studio2023: await readGame('studio2023.win'),
    /** A game like GameMaker 2024.4 writes, whose code pushes a function as a reference. */
    studio2024: await readGame('studio2024.win'),
    /** A game like YoYo Compiler writes, without bytecode because its code is native. */
    native: await readGame('native.win'),
};

/** The GameMaker Studio 2.3 game. */
export const fixture = {
    manifest,
    file: games.studio2,
    // the start of the game, which ends in the middle of a chunk
    broken: new File([games.studio2.slice(0, games.studio2.size / 2)], 'broken.win'),
    // the start of an AIFF sound file, which has the same magic as a game
    foreign: new File(['FORM', new Uint8Array([0, 0, 0, 30]), 'AIFFCOMM'], 'sound.aiff'),
    symbol: 'Objects.obj_player.Create',
    string: 'héllo ✓',
} satisfies Fixture;
