import { expect, test } from 'bun:test';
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

test('row of an expanded game with native code shows where its code is', async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'data.win': await games.native.bytes() });
    await findRow(page, 'data.win').locator('.monaco-tl-twistie').click();
    await findRow(page, 'data.win').filter({ hasText: 'native code' }).waitFor();

    expect(await readRowTexts(page)).toEqual(["data.win compiled to native code, which is in the game's .exe or .so file"]);
}, testTimeoutMs * 2);
