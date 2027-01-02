import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import {
    closeDialog,
    copyText,
    findWord,
    readCursor,
    readHover,
    readLines,
    readReferences,
    readResults,
    readUntil,
    readWordColor,
    waitForTabs,
    writeSettings,
} from '../../shell/testing/editor-testing';
import { listOtherHostRequests, startWorkbench, testTimeoutMs } from '../../shell/testing/page-testing';
import { dropFiles, expandRows, findRow, readRowIcon, readRowTexts, readSelectedRows } from '../../shell/testing/tree-testing';
import { fixture } from './fixture';
import { packGame } from './testing';

const openWorkbench = startWorkbench();
// the start of the method codicon's path, which the icon of a function's row draws
const functionIconPath = 'M4.69684 5.04043';

// delays each result of the decompiler's worker until `wait` is done, which gets the count of the results so far
async function delayResults(page: Page, wait: (resultCount: number) => Promise<void> | undefined) {
    let resultCount = 0;
    await page.route('**/engines/lua/worker.js', async route => {
        const response = await route.fetch();
        const delay = `self.Worker = class extends Worker {
            addEventListener(type, listener) {
                super.addEventListener(type, async event => {
                    if (type === 'message' && 'result' in event.data) await fetch('/delayed');
                    listener(event);
                });
            }
        };`;
        await route.fulfill({ response, body: `${delay}\n${await response.text()}` });
    });
    await page.route('**/delayed', async route => {
        await wait(++resultCount);
        await route.fulfill({ status: 204 });
    });
}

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

test('a Tab Size of 2 in the settings indents the open decompiled script with 2 spaces for each level', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac', 'shapes.lua');
    await findRow(page, 'sum').click();
    await waitForTabs(page, 'About', 'shapes.lua');
    const readSum = async () => (await readLines(page)).filter(line => /total = /.test(line));
    const defaultLines = ['    local total = 0', '        total = total + select(index, ...)'];
    expect(await readUntil(readSum, defaultLines)).toEqual(defaultLines);

    await writeSettings(page, '"editor.tabSize": 2');
    await closeDialog(page);

    const expected = ['  local total = 0', '    total = total + select(index, ...)'];
    expect(await readUntil(readSum, expected)).toEqual(expected);
}, testTimeoutMs);

test("opened script's line that starts inside a string keeps its tab and the other lines get spaces", async () => {
    const { page } = await openWorkbench();
    const game = packGame({ 'main.lua': 'local text = [[first\n\tsecond]]\nif text then\n\tprint(text)\nend\n' });
    await dropFiles(page, { 'game.love': await game.bytes() });
    await expandRows(page, 'game.love');
    await findRow(page, 'main.lua').click();
    await waitForTabs(page, 'About', 'main.lua');

    const expected = 'local text = [[first\n\tsecond]]\nif text then\n    print(text)\nend\n';
    expect(await readUntil(() => copyText(page), expected)).toBe(expected);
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

test("dropped LÖVE game opens while its scripts wait, shows a clicked script's code first and lists the functions at the end", async () => {
    const { page, violations } = await openWorkbench();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    // only lets the clicked script's result through, which comes after the result of the script that the click stops
    await delayResults(page, count => (count === 2 ? undefined : released));
    const names = Array.from({ length: 12 }, (_, index) => `shapes${index + 10}.lua`);
    const compiled = await fixture.file.bytes();
    const game = packGame({ ...Object.fromEntries(names.map(name => [name, compiled])), 'main.lua': 'function love.draw() end' });

    await dropFiles(page, { 'game.love': await game.bytes() });
    await expandRows(page, 'game.love', 'main.lua');
    const waiting = ['game.love decompiling 12 scripts…', 'main.lua', 'love.draw', ...names];
    expect(await readUntil(() => readRowTexts(page), waiting)).toEqual(waiting);

    await findRow(page, 'shapes15.lua').click();
    await waitForTabs(page, 'About', 'shapes15.lua');
    expect(await readUntil(async () => (await readLines(page))[0], 'local Shape = {}')).toBe('local Shape = {}');
    // waits for the next listing because the script's row only has the functions after it
    await findRow(page, 'game.love').filter({ hasText: 'decompiling 11 scripts…' }).waitFor();
    await expandRows(page, 'shapes15.lua');
    const functions = ['describe', 'makeCounter', 'multiply', 'Shape.area', 'Shape.new', 'Shape.scale', 'sum'];
    const listed = ['game.love decompiling 11 scripts…', ...waiting.slice(1, 9), ...functions, ...names.slice(6)];
    expect(await readUntil(() => readRowTexts(page), listed)).toEqual(listed);

    await findRow(page, 'shapes16.lua').click();
    await waitForTabs(page, 'About', 'shapes16.lua');
    const comment = ['-- shapes16.lua is still being decompiled…', ''];
    expect(await readUntil(() => readLines(page), comment)).toEqual(comment);

    release();
    expect(await readUntil(async () => (await readLines(page))[0], 'local Shape = {}')).toBe('local Shape = {}');
    const complete = ['game.love', ...listed.slice(1)];
    expect(await readUntil(() => readRowTexts(page), complete)).toEqual(complete);
    expect(await readSelectedRows(page)).toEqual(['shapes16.lua']);
    await expandRows(page, 'shapes16.lua');
    await findRow(page, 'Shape.scale').waitFor();
    expect(violations).toEqual([]);
}, testTimeoutMs);

test('LÖVE game shows the last of the waiting scripts that are clicked without a pause, closes while they wait and opens again', async () => {
    const { page, violations } = await openWorkbench();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    await delayResults(page, () => released);
    const names = Array.from({ length: 8 }, (_, index) => `shapes${index}.lua`);
    const compiled = await fixture.file.bytes();
    const bytes = await packGame(Object.fromEntries(names.map(name => [name, compiled]))).bytes();
    await dropFiles(page, { 'game.love': bytes });
    await expandRows(page, 'game.love');

    // clicks at the rows' places because the tree can draw another row in a row's element before the click gets there
    const places = await Promise.all(names.map(async name => (await findRow(page, name).boundingBox())!));
    for (const { x, y, width, height } of places) {
        await page.mouse.click(x + width / 2, y + height / 2);
    }

    await waitForTabs(page, 'About', 'shapes7.lua');
    const comment = ['-- shapes7.lua is still being decompiled…', ''];
    expect(await readUntil(() => readLines(page), comment)).toEqual(comment);

    await findRow(page, 'game.love').click();
    await page.keyboard.press('Delete');
    await waitForTabs(page, 'About');
    expect(await readUntil(() => readRowTexts(page), [])).toEqual([]);

    await dropFiles(page, { 'game.love': bytes });
    await expandRows(page, 'game.love');
    await findRow(page, 'shapes3.lua').click();
    await waitForTabs(page, 'About', 'shapes3.lua');
    release();

    expect(await readUntil(async () => (await readLines(page))[0], 'local Shape = {}')).toBe('local Shape = {}');
    expect(await readUntil(() => readRowTexts(page), ['game.love', ...names])).toEqual(['game.love', ...names]);
    expect(violations).toEqual([]);
}, testTimeoutMs);

test("LÖVE game lists a script's functions once the script's document shows the code that the decompiler didn't load for", async () => {
    const { page, violations } = await openWorkbench();
    // crashes the decompiler's first worker on its first script and starts the second worker from a missing file
    await page.route('**/engines/lua/worker.js', async route => {
        const response = await route.fetch();
        const breakWorkers = `let workerCount = 0;
        self.Worker = class extends Worker {
            constructor(url, options) {
                super(++workerCount === 2 ? '/missing.js' : url, options);
                this.number = workerCount;
            }
            postMessage(message) {
                if (this.number === 1) this.dispatchEvent(new ErrorEvent('error', { message: 'crash', cancelable: true }));
                else super.postMessage(message);
            }
        };`;
        await route.fulfill({ response, body: `${breakWorkers}\n${await response.text()}` });
    });
    const compiled = await fixture.file.bytes();
    const game = packGame({ 'a.lua': compiled, 'b.lua': compiled, 'c.lua': compiled });

    await dropFiles(page, { 'game.love': await game.bytes() });
    await expandRows(page, 'game.love');
    const missing = ["game.love 3 scripts aren't decompiled", 'a.lua not decompiled', 'b.lua not decompiled', 'c.lua not decompiled'];
    expect(await readUntil(() => readRowTexts(page), missing)).toEqual(missing);

    await findRow(page, 'b.lua').click();
    await waitForTabs(page, 'About', 'b.lua');
    expect(await readUntil(async () => (await readLines(page))[0], 'local Shape = {}')).toBe('local Shape = {}');
    await findRow(page, 'game.love').filter({ hasText: "2 scripts aren't decompiled" }).waitFor();
    await expandRows(page, 'b.lua');
    const functions = ['describe', 'makeCounter', 'multiply', 'Shape.area', 'Shape.new', 'Shape.scale', 'sum'];
    const listed = ["game.love 2 scripts aren't decompiled", missing[1], 'b.lua', ...functions, missing[3]];
    expect(await readUntil(() => readRowTexts(page), listed)).toEqual(listed);
    expect(await readSelectedRows(page)).toEqual(['b.lua']);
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
