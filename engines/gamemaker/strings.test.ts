import { parseTarget } from '#contract/document';
import type { StringUse } from '#contract/engine';
import { cutMark, maxStringLength, maxStrings } from '#contract/limits';
import { readRows, type Row } from '#contract/rows';
import { expect, test } from 'bun:test';
import { games } from './fixture';
import { listStrings } from './strings';
import { createGame, useGameMakerEngine, writePath } from './testing';

const connect = useGameMakerEngine();

// writes each string after the path of the row that uses it
function writeStrings(strings: StringUse[], rows: Row[]): string[] {
    return strings.map(({ text, user }) => {
        const parsed = parseTarget(user!);

        return `${'key' in parsed && writePath(rows, parsed.key)}: ${text}`;
    });
}

async function openStrings(file: File): Promise<string[]> {
    const engine = connect();
    const fileId = await engine.open(file.name, file);

    return writeStrings(await engine.listStrings(fileId), readRows(await engine.list(fileId)));
}

test('gamemaker engine lists each string with the innermost function or code that uses it', async () => {
    expect((await openStrings(games.studio2)).sort()).toEqual([
        'room0 Creation Code: welcome',
        'scr_announce: : ',
        'scr_button Button: Button',
        'scr_button describe: Button',
        'scr_button describe: function fake()',
        'scr_damage: héllo ✓',
    ]);
});

test('gamemaker engine lists the strings of a GameMaker: Studio 1 game, of a game with template strings and of a native game', async () => {
    expect((await openStrings(games.studio1)).sort()).toEqual(['room0 Creation Code: welcome', 'scr_announce: : ', 'scr_damage: héllo ✓']);
    expect((await openStrings(games.studio2023)).sort()).toEqual(['obj_player Create: {0}!', 'scr_score write_score: score {0} of {1}']);
    expect(await openStrings(games.native)).toEqual([]);
});

test('listStrings lists a string once for each row and leaves out empty strings and code without a row', () => {
    const game = createGame({ scripts: { scr_text: ['width', 'center'] } });
    const codeStrings = [
        { codes: [0], strings: ['a', '', 'a', 'b'] },
        { codes: [1, 0], strings: ['a'] },
        // has an entry without a row in the first function, like a function without a name
        { codes: [7, 1, 0], strings: ['a', 'c'] },
        { codes: [8], strings: ['d'] },
    ];

    const listed = listStrings(1, game, codeStrings);

    expect(writeStrings(listed, game.rows)).toEqual(['scr_text: a', 'scr_text: b', 'scr_text width: a', 'scr_text width: c']);
});

test('listStrings cuts a long string and stops at the most strings that a file lists', () => {
    const game = createGame({ oldScripts: ['scr_text'] });
    const strings = ['x'.repeat(maxStringLength + 1), ...Array.from({ length: maxStrings }, (_, index) => `${index}`)];

    const listed = listStrings(1, game, [{ codes: [0], strings }]);

    expect(listed).toHaveLength(maxStrings);
    expect(listed[0]?.text).toBe(`${'x'.repeat(maxStringLength - cutMark.length)}${cutMark}`);
});
