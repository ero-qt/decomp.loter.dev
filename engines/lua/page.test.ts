import { expect, test } from 'bun:test';
import {
    findWord,
    readCursor,
    readHover,
    readLines,
    readReferences,
    readResults,
    readUntil,
    readWordColor,
    waitForTabs,
} from '../../shell/editor-testing';
import { listOtherHostRequests, startWorkbench, testTimeoutMs } from '../../shell/page-testing';
import { dropFiles, expandRows, findRow, readRowIcon, readRowTexts } from '../../shell/tree-testing';
import { fixture } from './fixture';
import { packGame } from './testing';

const openWorkbench = startWorkbench();
// the start of the method codicon's path, which the icon of a function's row draws
const functionIconPath = 'M4.69684 5.04043';

test("dropped Lua bytecode lists its script and the script's functions without a policy violation", async () => {
    const { page, violations } = await openWorkbench();

    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac', 'shapes.lua');

    // the Symbols view sorts the functions by name
    expect(await readRowTexts(page)).toEqual([
        'shapes.luac',
        'shapes.lua',
        'describe',
        'makeCounter',
        'multiply',
        'Shape.area',
        'Shape.new',
        'Shape.scale',
        'sum',
    ]);
    expect(await readRowIcon(page, 'sum')).toContain(functionIconPath);
    expect(violations).toEqual([]);
}, testTimeoutMs);

test("clicked script opens as Lua with the Lua grammar's colors", async () => {
    const { page, violations, requests } = await openWorkbench();
    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac', 'shapes.lua');

    await findRow(page, 'shapes.lua').click();
    await waitForTabs(page, 'About', 'shapes.lua');

    expect(await readUntil(async () => (await readLines(page))[0], 'local Shape = {}')).toBe('local Shape = {}');
    // the script's empty token is at the start of the first line and doesn't change the color of `local`
    expect(await readUntil(() => readWordColor(page, 'local Shape = {}', 'local'), '#609fd2')).toBe('#609fd2');
    expect(await readUntil(() => readWordColor(page, 'triangle = 3', '3'), '#deb684')).toBe('#deb684');
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs);

test("clicked function opens its script with the cursor on the function's name", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac', 'shapes.lua');

    await findRow(page, 'Shape.area').click();
    await waitForTabs(page, 'About', 'shapes.lua');

    expect(await readUntil(() => readCursor(page), 'Ln 22, Col 16')).toBe('Ln 22, Col 16');
}, testTimeoutMs);

test("hover on a function's name shows the declaration, the script and the lines of the source", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac', 'shapes.lua');
    await findRow(page, 'Shape.area').click();
    await waitForTabs(page, 'About', 'shapes.lua');

    // waits for the grammar's colors because the hover needs the name in an element of its own
    await readUntil(async () => (await readWordColor(page, 'function Shape:area()', 'area')) !== undefined, true);

    expect(await readHover(page, 'function Shape:area()', 'area')).toEqual(['function Shape:area()', 'in shapes.lua', 'lines 24-26']);
}, testTimeoutMs);

test("F12 on a parameter's use moves the cursor to the parameter's declaration", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac', 'shapes.lua');
    await findRow(page, 'multiply').click();
    await waitForTabs(page, 'About', 'shapes.lua');

    await findWord(page, 'return left * right', 'right').click();
    await page.keyboard.press('F12');

    expect(await readUntil(() => readCursor(page), 'Ln 6, Col 31')).toBe('Ln 6, Col 31');
}, testTimeoutMs);

test('Ctrl+Shift+F `"héllo` lists the string `"héllo ✓"` and opens the script with the cursor on the string', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac');

    await page.keyboard.press('Control+Shift+F');
    await page.keyboard.insertText('"héllo');

    const expected = ['symbol-string "héllo ✓" shapes.lua • shapes.luac'];
    expect(await readUntil(() => readResults(page), expected)).toEqual(expected);
    await page.locator('.quick-input-list .monaco-list-row').click();
    await waitForTabs(page, 'About', 'shapes.lua');
    expect(await readUntil(() => readCursor(page), 'Ln 3, Col 19')).toBe('Ln 3, Col 19');
}, testTimeoutMs);

test('dropped LÖVE game lists its folder, resources and scripts and only opens the plain and the compiled script', async () => {
    const { page, violations } = await openWorkbench();
    const game = packGame({
        'main.lua': '-- starts the game\nlocal title = "Shapes"\nfunction love.draw() end',
        'libs/shapes.lua': await fixture.file.bytes(),
        'images/player.png': 'an image',
    });

    await dropFiles(page, { 'game.love': await game.bytes() });
    await expandRows(page, 'game.love', 'libs', 'Resources');

    expect(await readRowTexts(page)).toEqual([
        'game.love',
        'Resources',
        'images/player.png 8 bytes',
        'libs',
        'shapes.lua',
        'main.lua',
    ]);

    // double-clicks the resource because the next click would replace the preview tab of a single click
    await findRow(page, 'images/player.png').dblclick();
    await findRow(page, 'main.lua').click();
    await waitForTabs(page, 'About', 'main.lua');
    expect(await readUntil(async () => (await readLines(page))[1], 'local title = "Shapes"')).toBe('local title = "Shapes"');
    expect(await readUntil(() => readWordColor(page, 'local title', 'local'), '#609fd2')).toBe('#609fd2');

    await expandRows(page, 'main.lua');
    await findRow(page, 'love.draw').click();
    expect(await readUntil(() => readCursor(page), 'Ln 3, Col 15')).toBe('Ln 3, Col 15');

    await findRow(page, 'shapes.lua').click();
    await waitForTabs(page, 'About', 'shapes.lua');
    expect(await readUntil(async () => (await readLines(page))[0], 'local Shape = {}')).toBe('local Shape = {}');
    expect(violations).toEqual([]);
}, testTimeoutMs);

test('dropped LÖVE game keeps a script that the decompiler refuses and opens its document with the reason', async () => {
    const { page, violations } = await openWorkbench();
    const game = packGame({ 'main.lua': await fixture.file.bytes(), 'player.lua': await fixture.broken.bytes() });

    await dropFiles(page, { 'game.love': await game.bytes() });
    await expandRows(page, 'game.love');

    const expected = ["game.love 1 script isn't decompiled", 'main.lua', 'player.lua not decompiled'];
    expect(await readUntil(() => readRowTexts(page), expected)).toEqual(expected);

    await findRow(page, 'main.lua').dblclick();
    await waitForTabs(page, 'About', 'main.lua');
    expect(await readUntil(async () => (await readLines(page))[0], 'local Shape = {}')).toBe('local Shape = {}');

    const reason = "-- The decompiler can't read player.lua: unexpected end of input at offset ";
    await findRow(page, 'player.lua').click();
    await waitForTabs(page, 'About', 'main.lua', 'player.lua');
    expect(await readUntil(async () => (await readLines(page))[0]?.startsWith(reason), true)).toBe(true);
    expect(violations).toEqual([]);
}, testTimeoutMs);

test('F12 on a call in a LÖVE game opens the script with the function and Shift+F12 lists the calls', async () => {
    const { page, violations } = await openWorkbench();
    const game = packGame({
        'main.lua': 'function love.load()\n    Timer.after(1)\nend',
        'timer.lua': 'Timer = {}\nfunction Timer.after(delay)\nend',
    });
    await dropFiles(page, { 'game.love': await game.bytes() });
    await expandRows(page, 'game.love');
    await findRow(page, 'main.lua').dblclick();
    await waitForTabs(page, 'About', 'main.lua');

    await findWord(page, 'Timer.after(1)', 'after').click();
    await page.keyboard.press('F12');
    await waitForTabs(page, 'About', 'main.lua', 'timer.lua');
    expect(await readUntil(() => readCursor(page), 'Ln 2, Col 16')).toBe('Ln 2, Col 16');

    await page.keyboard.press('Shift+F12');
    expect((await readReferences(page)).filter(row => row.includes('.lua'))).toEqual(['main.lua 1', 'timer.lua 1']);
    expect(violations).toEqual([]);
}, testTimeoutMs);

test('F12 on a function of a required script in a LÖVE game opens the script with the function', async () => {
    const { page, violations } = await openWorkbench();
    const game = packGame({
        'main.lua': "local Timer = require 'hump.timer'\nTimer.after(1)",
        'hump/timer.lua': 'local Timer = {}\nfunction Timer.after(delay)\nend\nreturn Timer',
    });
    await dropFiles(page, { 'game.love': await game.bytes() });
    await expandRows(page, 'game.love');
    await findRow(page, 'main.lua').dblclick();
    await waitForTabs(page, 'About', 'main.lua');

    await findWord(page, 'Timer.after(1)', 'after').click();
    await page.keyboard.press('F12');
    await waitForTabs(page, 'About', 'main.lua', 'timer.lua');
    expect(await readUntil(() => readCursor(page), 'Ln 2, Col 16')).toBe('Ln 2, Col 16');
    expect(violations).toEqual([]);
}, testTimeoutMs);

test("page refuses dropped Lua bytecode when the decompiler's wasm file doesn't load and opens the next file", async () => {
    const { page } = await openWorkbench();
    // fails the first request like a server that is down for a moment
    await page.route('**/engines/lua/*.wasm', route => route.fulfill({ status: 503 }), { times: 1 });
    const bytes = await fixture.file.bytes();

    await dropFiles(page, { 'first.luac': bytes, 'second.luac': bytes });
    await expandRows(page, 'second.luac');

    expect(await readRowTexts(page)).toEqual([
        expect.stringMatching(/^first\.luac The Lua engine couldn't load its decompiler: ./),
        'second.luac',
        'shapes.lua',
    ]);
}, testTimeoutMs);
