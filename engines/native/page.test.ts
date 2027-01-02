import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import {
    closeDialog,
    readCursor,
    readLines,
    readUntil,
    readWordColor,
    waitForTabs,
    writeSettings,
} from '../../shell/testing/editor-testing';
import { listOtherHostRequests, startWorkbench, testTimeoutMs, waitForEngineReplies } from '../../shell/testing/page-testing';
import { dropFiles, expandRows, findProgressStrip, findRow, readRowTexts } from '../../shell/testing/tree-testing';
import { readFixture } from './testing';

const openWorkbench = startWorkbench();
const shapes = await (await readFixture('shapes-x64.so')).bytes();
const dll = await (await readFixture('shapes.dll')).bytes();
const pdb = await (await readFixture('shapes.pdb')).bytes();
const big = await (await readFixture('big-x64.so')).bytes();
const nativeFiles = /\/engines\/native\/(?!manifest\.json)/;
// waits longer than the other page tests because the worker compiles a 10 MB module and Ghidra loads its language
const nativeTimeoutMs = testTimeoutMs * 4;

// picks the item with the keyboard once the menu shows the item as focused because the menu can miss an early click
async function pickMenuItem(page: Page, label: string) {
    await page.getByRole('menuitem', { name: label }).hover();
    await page.locator('.context-view .action-item.focused').filter({ hasText: label }).waitFor();
    await page.keyboard.press('Enter');
}

test("dropped elf file lists its namespace and classes, and a click on a class opens its C with the theme's colors", async () => {
    const { page, violations, requests } = await openWorkbench();

    await dropFiles(page, { 'shapes-x64.so': shapes });
    await expandRows(page, 'shapes-x64.so', 'geometry');
    await findRow(page, 'Rect').click();
    await waitForTabs(page, 'About', 'Rect.c');
    const areaLine = await readUntil(async () => (await readLines(page)).find(line => line.includes('geometry::Rect::area(')) !== undefined, true);

    expect(areaLine).toBe(true);
    const signature = (await readLines(page)).find(line => line.includes('geometry::Rect::area('))!;
    // reads the name's last part because the editor splits the name at `::` once the C grammar colored the line too
    expect(await readUntil(() => readWordColor(page, signature, 'area'), '#dcd2a5')).toBe('#dcd2a5');
    expect(await readUntil(() => readWordColor(page, 'return ', 'return'), '#d48aad')).toBe('#d48aad');
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, nativeTimeoutMs);

test('a Tab Size of 2 in the settings indents the open C with 2 spaces for each level', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes-x64.so': shapes });
    await expandRows(page, 'shapes-x64.so', 'geometry');
    await findRow(page, 'Rect').click();
    await waitForTabs(page, 'About', 'Rect.c');
    const readRect = async () => (await readLines(page)).filter(line => /int width_;|return \(Corner\)/.test(line));
    const defaultLines = ['    int width_;', '    return (Corner)*this;'];
    await readUntil(async () => (await readRect()).length, 2);
    expect(await readRect()).toEqual(defaultLines);

    await writeSettings(page, '"editor.tabSize": 2');
    await closeDialog(page);

    const expected = ['  int width_;', '  return (Corner)*this;'];
    expect(await readUntil(readRect, expected)).toEqual(expected);
}, nativeTimeoutMs);

test('workbench loads the native worker, the module, the C grammar and the language only after a drop, and the language once', async () => {
    const { page, requests } = await openWorkbench();
    const startRequests = [...requests];
    const isLanguage = (url: string) => /\/engines\/native\/module-[0-9a-f]{8}\/sleigh\/x86\/x86-64\.sla$/.test(url);

    await dropFiles(page, { 'shapes-x64.so': shapes });
    await expandRows(page, 'shapes-x64.so', 'geometry');
    await readUntil(async () => requests.some(url => /\/c\.tmLanguage/.test(url)) && requests.some(isLanguage), true);
    const listedRequests = [...requests];

    await findRow(page, 'Rect').click();
    await waitForTabs(page, 'About', 'Rect.c');
    await readUntil(() => readWordColor(page, 'return ', 'return'), '#d48aad');
    const language = requests.filter(isLanguage);
    const grammar = requests.filter(url => /\/c\.tmLanguage/.test(url));

    expect(startRequests.filter(url => nativeFiles.test(url))).toEqual([]);
    expect(listedRequests.some(url => url.endsWith('/engines/native/worker.js'))).toBe(true);
    expect(listedRequests.some(url => /\/engines\/native\/module-[0-9a-f]{8}\/rizin\.mjs$/.test(url))).toBe(true);
    expect(listedRequests.some(url => /\/engines\/native\/module-[0-9a-f]{8}\/rizin\.wasm$/.test(url))).toBe(true);
    expect(language.length).toBe(1);
    expect(grammar.length).toBeGreaterThanOrEqual(1);
    expect(startRequests.filter(url => grammar.includes(url))).toEqual([]);
    expect(listedRequests.filter(isLanguage)).toEqual(language);
}, nativeTimeoutMs);

test("dropped dll shows its missing pdb, and the pdb picked from the missing file's row adds the dll's static functions", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.dll': dll });
    await expandRows(page, 'shapes.dll', '1 file not loaded');
    const before = await readRowTexts(page);

    const chooser = page.waitForEvent('filechooser');
    await findRow(page, 'shapes.pdb').click();
    await (await chooser).setFiles({ name: 'shapes.pdb', mimeType: 'application/octet-stream', buffer: Buffer.from(pdb) });
    await findRow(page, 'shapes.pdb').waitFor({ state: 'detached' });
    await findRow(page, 'classify').waitFor();

    expect(before).toContain('shapes.pdb not loaded');
    expect(before).not.toContain('classify');
    expect(await readRowTexts(page)).toContain('geometry');
}, nativeTimeoutMs);

test("Show Assembly to the Side in rect_area's menu opens rect_area.asm with the theme's mnemonic and register colors", async () => {
    const { page, violations, requests } = await openWorkbench();
    await dropFiles(page, { 'shapes-x64.so': shapes });
    await expandRows(page, 'shapes-x64.so');

    await findRow(page, 'rect_area').click({ button: 'right' });
    await pickMenuItem(page, 'Show Assembly to the Side');
    const assemblyTab = page.locator('.tab .label-name').getByText('rect_area.asm', { exact: true });
    await assemblyTab.waitFor();
    await page.locator('.editor-group-container').filter({ has: assemblyTab }).locator('.view-line').first().click();
    const moveLine = '00001a49  mov ebx, edi';

    expect(await readUntil(() => readWordColor(page, moveLine, 'mov'), '#d48aad')).toBe('#d48aad');
    expect(await readUntil(() => readWordColor(page, moveLine, 'edi'), '#569cd6')).toBe('#569cd6');
    expect(requests.filter(url => /assembly\.tmLanguage/.test(url)).length).toBeGreaterThanOrEqual(1);
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, nativeTimeoutMs);

// keeps the second read that the page sends to an engine's worker back until `releaseRead` runs, because the test then
// acts between a document's first piece and its second
async function delaySecondRead(page: Page) {
    await page.evaluate(() => {
        const send = window.Worker.prototype.postMessage as (this: Worker, message: object) => void;
        const state = { reads: 0, release: () => {} };
        Object.assign(window, { releaseRead: () => state.release() });
        window.Worker.prototype.postMessage = function (this: Worker, message: object) {
            if ('method' in message && message.method === 'read' && ++state.reads === 2) {
                state.release = () => send.call(this, message);
            } else {
                send.call(this, message);
            }
        };
    });
}

test("big_sum's assembly shows its first piece while the engine writes the rest, which leaves the cursor and the scroll position alone", async () => {
    const { page } = await openWorkbench();
    await delaySecondRead(page);
    await dropFiles(page, { 'big-x64.so': big });
    await expandRows(page, 'big-x64.so');
    await findRow(page, 'big_sum').click({ button: 'right' });
    await pickMenuItem(page, 'Show Assembly to the Side');
    const assemblyTab = page.locator('.tab .label-name').getByText('big_sum.asm', { exact: true });
    const lines = page.locator('.editor-group-container').filter({ has: assemblyTab }).locator('.view-line');

    // clicks a line first because the document opens beside the active group, whose editor the helpers read
    await lines.first().click();
    await page.keyboard.press('Control+g');
    await page.keyboard.insertText('15000');
    await page.keyboard.press('Enter');
    const cursor = await readUntil(() => readCursor(page), 'Ln 15000, Col 1');
    const shown = await readLines(page);
    // reads the top of the scrollbar's slider, which moves up when lines come below the shown lines
    const slider = page.locator('.editor-group-container.active .monaco-editor .editor-scrollable > .scrollbar.vertical > .slider');
    const readSliderTop = async () => Math.round((await slider.boundingBox())!.y);
    const firstPieceTop = await readSliderTop();

    await page.evaluate(() => (window as unknown as { releaseRead: () => void }).releaseRead());
    await waitForEngineReplies(page, 'read', 2);
    await readUntil(async () => (await readSliderTop()) < firstPieceTop, true);

    expect(await readSliderTop()).toBeLessThan(firstPieceTop);
    expect(await readCursor(page)).toBe(cursor);
    expect(await readLines(page)).toEqual(shown);
    await page.keyboard.press('Control+End');
    expect(await readUntil(() => readCursor(page), 'Ln 57348, Col 1')).toBe('Ln 57348, Col 1');
    expect(await findProgressStrip(page).isVisible()).toBe(false);
}, nativeTimeoutMs);
