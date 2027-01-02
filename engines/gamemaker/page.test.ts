import { expect, test } from 'bun:test';
import {
    closeDialog,
    findWord,
    readCursor,
    readHover,
    readLines,
    readReferences,
    readUntil,
    readWordColor,
    waitForTabs,
    writeSettings,
} from '../../shell/testing/editor-testing';
import { listOtherHostRequests, startWorkbench, testTimeoutMs } from '../../shell/testing/page-testing';
import { dropFiles, expandRows, findRow, readRowTexts } from '../../shell/testing/tree-testing';
import { games } from './fixture';

const openWorkbench = startWorkbench();

test('dropped data.win lists the resources, objects, rooms, scripts and timelines of the game without a policy violation', async () => {
    const { page, violations, requests } = await openWorkbench();

    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects', 'obj_player', 'Rooms', 'room0', 'Scripts', 'scr_text');

    // the Symbols view puts the section before the folders and sorts the folders and the rows of a folder by name
    expect(await readRowTexts(page)).toEqual([
        'data.win',
        'Resources',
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
        'scr_scores',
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

test("dropped data.win loads the engine's assemblies without Magick.NET", async () => {
    const { page, requests } = await openWorkbench();

    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects');
    const assemblies = requests.filter(url => /\/engines\/gamemaker\/_framework\/.+\.wasm$/.test(url));

    expect(assemblies.some(url => url.includes('/UndertaleModLib.'))).toBe(true);
    expect(assemblies.filter(url => url.includes('/Magick.NET'))).toEqual([]);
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

test('{ put on the same line in the settings writes the open GML again', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects', 'obj_player');
    await findRow(page, 'Step').click();
    await waitForTabs(page, 'About', 'obj_player Step.gml');
    const readCondition = async () => (await readLines(page))[1];
    expect(await readUntil(readCondition, 'if (keyboard_check(vk_left))')).toBe('if (keyboard_check(vk_left))');

    await writeSettings(page, '"decompiler.gamemaker.braceOnSameLine": true');
    await closeDialog(page);

    expect(await readUntil(readCondition, 'if (keyboard_check(vk_left)) {')).toBe('if (keyboard_check(vk_left)) {');
}, testTimeoutMs * 2);

test('a Tab Size of 2 in the settings indents the open GML with 2 spaces for each level', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Scripts');
    await findRow(page, 'scr_damage').click();
    await waitForTabs(page, 'About', 'scr_damage.gml');
    const readDamage = async () => (await readLines(page)).filter(line => /total = |total;/.test(line));
    const defaultLines = ['    var total = arg1 * 2;', '        arg0.hp -= total;'];
    expect(await readUntil(readDamage, defaultLines)).toEqual(defaultLines);

    await writeSettings(page, '"editor.tabSize": 2');
    await closeDialog(page);

    const expected = ['  var total = arg1 * 2;', '    arg0.hp -= total;'];
    expect(await readUntil(readDamage, expected)).toEqual(expected);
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

test("hover on a call shows the function's declaration, F12 opens the function and Shift+F12 lists its users", async () => {
    const { page, violations } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects', 'obj_player');
    await findRow(page, 'Step').dblclick();
    await waitForTabs(page, 'About', 'obj_player Step.gml');

    // waits for the grammar's colors because the hover needs the name in an element of its own
    await readUntil(async () => (await readWordColor(page, 'scr_damage(id, 3)', 'scr_damage')) !== undefined, true);

    expect(await readHover(page, 'scr_damage(id, 3)', 'scr_damage')).toEqual(['function scr_damage(arg0, arg1)', 'in Scripts']);

    await findWord(page, 'scr_damage(id, 3)', 'scr_damage').click();
    await page.keyboard.press('F12');
    await waitForTabs(page, 'About', 'obj_player Step.gml', 'scr_damage.gml');
    expect(await readUntil(() => readCursor(page), 'Ln 1, Col 10')).toBe('Ln 1, Col 10');

    await page.keyboard.press('Shift+F12');
    expect(await readReferences(page)).toEqual([
        'obj_player Step.gml 1',
        'scr_damage.gml 1',
        'function scr_damage(arg0, arg1)',
        'tl_intro Moment 30.gml 1',
    ]);
    expect(violations).toEqual([]);
}, testTimeoutMs * 2);

test('F12 on a global variable opens the line of another code entry that sets it and hovers show an object and a parameter', async () => {
    const { page, violations } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Objects', 'obj_player');
    await findRow(page, 'Draw GUI').dblclick();
    await waitForTabs(page, 'About', 'obj_player Draw GUI.gml');
    // waits for the grammar's colors because the click needs the name in an element of its own
    await readUntil(async () => (await readWordColor(page, 'global.lives_left', 'lives_left')) !== undefined, true);

    await findWord(page, 'global.lives_left', 'lives_left').click();
    await page.keyboard.press('F12');
    await waitForTabs(page, 'About', 'obj_player Draw GUI.gml', 'room0 Creation Code.gml');
    expect(await readUntil(() => readCursor(page), 'Ln 1, Col 8')).toBe('Ln 1, Col 8');

    await expandRows(page, 'Scripts');
    await findRow(page, 'scr_damage').dblclick();
    await waitForTabs(page, 'About', 'obj_player Draw GUI.gml', 'room0 Creation Code.gml', 'scr_damage.gml');
    await readUntil(async () => (await readWordColor(page, 'instance_create_depth(', 'obj_player')) !== undefined, true);

    expect(await readHover(page, 'instance_create_depth(', 'obj_player')).toEqual(['obj_player', 'in Objects']);
    expect(await readHover(page, 'arg0.hp > total', 'arg0')).toEqual(['function scr_damage(arg0, arg1)']);
    expect(violations).toEqual([]);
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

test("Resources has a folder for each type and a click on a resource doesn't open a document", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'data.win': await games.studio2.bytes() });
    await expandRows(page, 'data.win', 'Resources', 'Fonts', 'Sprites', 'Scripts');

    expect((await readRowTexts(page)).slice(0, 13)).toEqual([
        'data.win',
        'Resources',
        'Extensions',
        'Fonts',
        'fnt_menu Arial 12',
        'Paths',
        'Shaders',
        'Sounds',
        'Sprites',
        'spr_enemy 32 x 48, 2 frames',
        'spr_player 1 x 1',
        'Tile Sets',
        'Objects',
    ]);

    await findRow(page, 'spr_enemy').dblclick();
    // opens a script last and waits for its document, because a document of the clicks before it would come first
    await findRow(page, 'scr_text').dblclick();

    await waitForTabs(page, 'About', 'scr_text.gml');
}, testTimeoutMs * 2);

test('row of an expanded game with native code shows where its code is above the resources', async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'data.win': await games.native.bytes() });
    await findRow(page, 'data.win').locator('.monaco-tl-twistie').click();
    await findRow(page, 'data.win').filter({ hasText: 'native code' }).waitFor();

    expect(await readRowTexts(page)).toEqual(["data.win compiled to native code, which is in the game's .exe or .so file", 'Resources']);
}, testTimeoutMs * 2);
