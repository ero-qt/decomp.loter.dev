import { expect, test } from 'bun:test';
import { readCursor, readLines, readUntil, readWordColor, waitForTabs } from '../../shell/editor-testing';
import { listOtherHostRequests, startWorkbench, testTimeoutMs } from '../../shell/page-testing';
import { dropFiles, expandRows, findRow, readRowTexts } from '../../shell/tree-testing';
import { games } from './fixture';

const openWorkbench = startWorkbench();

test('dropped data.win lists the objects, rooms, scripts and timelines of the game without a policy violation', async () => {
    const { page, violations, requests } = await openWorkbench();

    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects', 'obj_player', 'Rooms', 'room0', 'Scripts', 'scr_text');

    // the Symbols view sorts the sections and the rows of a section by name
    expect(await readRowTexts(page)).toEqual([
        'data.win',
        'Objects',
        'obj_enemy',
        'obj_player',
        'Alarm 0',
        'Collision with obj_enemy',
        'Create',
        'Draw GUI',
        'Key Press - Space',
        'Step',
        'Rooms',
        'room0',
        'Creation Code',
        'obj_player 100000 Creation Code',
        'obj_player 100000 Pre-Create',
        'Scripts',
        'scr_button',
        'scr_text',
        'text_center',
        'text_width',
        'scr_announce',
        'scr_damage',
        'Timelines',
    ]);
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs * 2);

test("clicked event opens its GML with the GML grammar's colors", async () => {
    const { page, violations } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects', 'obj_player', 'Scripts');

    await findRow(page, 'Step').click();
    await waitForTabs(page, 'About', 'obj_player Step.gml');

    expect(await readUntil(async () => (await readLines(page))[0], 'steps += 1;')).toBe('steps += 1;');
    expect(await readUntil(() => readWordColor(page, 'if (keyboard_check', 'if'), '#d48aad')).toBe('#d48aad');

    await findRow(page, 'scr_button').click();
    await waitForTabs(page, 'About', 'scr_button.gml');
    expect(await readUntil(() => readWordColor(page, 'return "Button"', '"Button"'), '#c7988b')).toBe('#c7988b');
    expect(violations).toEqual([]);
}, testTimeoutMs * 2);

test("string of a GameMaker: Studio 1 game that ends with a backslash doesn't color the code after it", async () => {
    const { page } = await openWorkbench();
    const bytes = Buffer.from(await games.studio1.bytes());
    // replaces a string with a string of the same length
    bytes.write('C:\\dir\\', bytes.indexOf('welcome\0'));
    await dropFiles(page, { 'data.win': bytes });
    await expandRows(page, 'data.win', 'Rooms', 'room0');

    await findRow(page, 'Creation Code').first().click();
    await waitForTabs(page, 'About', 'room0 Creation Code.gml');

    const line = 'scr_announce("C:\\dir\\", global';
    expect(await readUntil(() => readWordColor(page, line, '"C:\\dir\\"'), '#c7988b')).toBe('#c7988b');
    expect(await readWordColor(page, line, 'global')).toBe(await readWordColor(page, 'global.lives_left = 3;', 'global'));
}, testTimeoutMs * 2);

test("clicked function opens the code that declares it with the cursor on the function's name", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Scripts', 'scr_text');

    await findRow(page, 'text_center').click();
    await waitForTabs(page, 'About', 'scr_text.gml');
    expect(await readUntil(() => readCursor(page), 'Ln 6, Col 10')).toBe('Ln 6, Col 10');

    await findRow(page, 'scr_damage').click();
    await waitForTabs(page, 'About', 'scr_damage.gml');
    expect(await readUntil(() => readCursor(page), 'Ln 1, Col 10')).toBe('Ln 1, Col 10');
}, testTimeoutMs * 2);

test("tab of an event's or an instance's code shows the object or the room too", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects', 'obj_enemy', 'Rooms', 'room0');

    // double-clicks because the next click would replace the preview tab of a single click
    await findRow(page, 'Create').dblclick();
    await waitForTabs(page, 'About', 'obj_enemy Create.gml');
    await findRow(page, 'obj_player 100000').dblclick();
    await waitForTabs(page, 'About', 'obj_enemy Create.gml', 'room0 obj_player 100000 Creation Code.gml');
}, testTimeoutMs * 2);

test('row of an expanded game with native code shows where its code is', async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'data.win': await games.native.bytes() });
    await findRow(page, 'data.win').locator('.monaco-tl-twistie').click();
    await findRow(page, 'data.win').filter({ hasText: 'native code' }).waitFor();

    expect(await readRowTexts(page)).toEqual(["data.win compiled to native code, which is in the game's .exe or .so file"]);
}, testTimeoutMs * 2);
