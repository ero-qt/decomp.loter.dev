import { failed, ok, type Reply } from '#contract/reply';
import { expect, test } from 'bun:test';
import { fixture, games } from './fixture';
import { createGameMakerHandlers } from './handlers';
import { loadTestRuntime, useGameMakerEngine, writeChunks } from './testing';

const connect = useGameMakerEngine();

// opens the files one after the other in the same handlers, because a refused file mustn't break the next file
async function openFiles(...opened: File[]): Promise<Reply<void>[]> {
    const handlers = createGameMakerHandlers(loadTestRuntime);
    const replies: Reply<void>[] = [];
    for (const [index, file] of opened.entries()) {
        replies.push(await handlers.open(index + 1, file.name, file, new AbortController().signal));
    }

    return replies;
}

test('gamemaker engine claims the game file of each platform and a game under any other name', async () => {
    const engine = connect();

    for (const name of ['data.win', 'game.unx', 'game.ios', 'game.droid', 'DATA.WIN', 'data.bin']) {
        expect([name, await engine.claims(name, games.studio2)]).toEqual([name, true]);
    }
});

test("gamemaker engine doesn't claim an AIFF file, a file with another first chunk, a cut header or a text file", async () => {
    const engine = connect();
    const others = [
        fixture.foreign,
        writeChunks('audiogroup1.win', [['AUDO', [0, 0, 0, 0]]]),
        new File([games.studio2.slice(0, 11)], 'short.win'),
        new File(['some notes'], 'notes.win'),
        new File([], 'empty.win'),
    ];

    for (const file of others) {
        expect([file.name, await engine.claims(file.name, file)]).toEqual([file.name, false]);
    }
});

test("gamemaker engine refuses a file that is cut off or isn't a game and opens the next file", async () => {
    const { size } = games.studio2;
    const broken = [
        new File([games.studio2.slice(0, size / 2)], 'half.win'),
        new File([games.studio2.slice(0, -1)], 'cut.win'),
        new File([games.studio2.slice(0, 4)], 'start.win'),
        new File(['not a game'], 'text.win'),
        new File([], 'empty.win'),
        writeChunks('short.win', [['GEN8', []]], 4),
        writeChunks('unknown.win', [['GEN8', []], ['ABCD', []]]),
    ];

    for (const file of broken) {
        expect(await openFiles(file, games.studio2)).toEqual([failed(`${file.name} isn't a readable GameMaker game.`), ok(undefined)]);
    }
});

test("gamemaker engine refuses a game with a chunk that is longer than the file and doesn't read the chunk", async () => {
    const bytes = await games.studio1.bytes();
    new DataView(bytes.buffer).setUint32(Buffer.from(bytes).indexOf('STRG') + 4, 0xfffffff0, true);

    expect(await openFiles(new File([bytes], 'long.win'), games.studio1)).toEqual([
        failed("long.win isn't a readable GameMaker game."),
        ok(undefined),
    ]);
});
