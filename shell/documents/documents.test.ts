import { fakeManifest, sampleFiles } from '#contract/fake';
import { expect, test } from 'bun:test';
import type { Locator, Page } from 'playwright';
import {
    aboutTab,
    closeTab,
    findTab,
    openCircle,
    readActiveTab,
    readCursor,
    readLines,
    readTabs,
    readUntil,
    readWordColor,
    waitForTabs,
} from '../testing/editor-testing';
import {
    countEngineCalls,
    countEngineCancels,
    findOpenFilesButton,
    listOtherHostRequests,
    runCommand,
    startWorkbench,
    testTimeoutMs,
    waitForEngineCalls,
    waitForEngineReplies,
} from '../testing/page-testing';
import { dropAndWait, dropFiles, expandRows, findProgressStrip, findRow, findRows, startWithEngines, testEngine } from '../testing/tree-testing';

const openWorkbench = startWorkbench();
const drawing = await sampleFiles.drawing.text();
const shapes = await sampleFiles.shapes.text();
const user = 'fake\nnamespace N\n public class User\n  public interface Inner\n  public method Run\n   uses lib.fake|L.Thing\n';

async function startTestEngine(page: Page, files: Record<string, string>) {
    await startWithEngines(page, { test: testEngine });
    await dropAndWait(page, files);
    for (const name of Object.keys(files)) {
        await expandRows(page, name);
    }
}

// finds `Listed` by the place of its file because each file of the test engine has the row `Listed`
function findListed(page: Page, fileIndex: number): Locator {
    return findRows(page).filter({ hasText: /^Listed$/ }).nth(fileIndex);
}

// reads the active editor's focused element, which takes the keyboard's input
function readFocusedInput(page: Page): Promise<{ element: string; isReadOnly: boolean } | undefined> {
    return page.evaluate(() => {
        const input = document.querySelector('.editor-group-container.active .monaco-editor :focus');

        return input ? { element: input.tagName, isReadOnly: input.hasAttribute('readonly') } : undefined;
    });
}

test('click on `Draw` opens `Circle.code` in the preview tab with the cursor on `Draw`', async () => {
    const { page, violations, requests } = await openWorkbench();

    await openCircle(page, drawing, 'Draw');

    expect(await readTabs(page)).toEqual([aboutTab, { label: 'Circle.code', isPreview: true }]);
    expect(await readUntil(() => readCursor(page), 'Ln 5, Col 19')).toBe('Ln 5, Col 19');
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs);

test("click on another file's class replaces the preview tab", async () => {
    const { page } = await openWorkbench();
    // waits for both files because the tree draws its rows again when a file opens
    await dropAndWait(page, { 'drawing.fake': drawing, 'shapes.fake': shapes });
    await expandRows(page, 'shapes.fake', 'Shapes', 'drawing.fake', 'Drawing', 'Circle');
    await findRow(page, 'Draw').click();
    await waitForTabs(page, 'About', 'Circle.code');

    await findRow(page, 'Shape').click();
    await waitForTabs(page, 'About', 'Shape.code');

    expect(await readTabs(page)).toEqual([aboutTab, { label: 'Shape.code', isPreview: true }]);
    expect(await readUntil(() => readCursor(page), 'Ln 1, Col 23')).toBe('Ln 1, Col 23');
}, testTimeoutMs);

test("double-click on `Draw` opens `Circle.code` in a kept tab that a later click on another file's class doesn't replace", async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'drawing.fake': drawing, 'shapes.fake': shapes });
    await expandRows(page, 'shapes.fake', 'Shapes', 'drawing.fake', 'Drawing', 'Circle');

    await findRow(page, 'Draw').dblclick();

    const kept = [aboutTab, { label: 'Circle.code', isPreview: false }];
    expect(await readUntil(() => readTabs(page), kept)).toEqual(kept);
    await findRow(page, 'Shape').click();
    await waitForTabs(page, 'About', 'Circle.code', 'Shape.code');
    expect(await readTabs(page)).toEqual([...kept, { label: 'Shape.code', isPreview: true }]);
}, testTimeoutMs);

test('a document that the engine wrote in part shows its rest once the engine wrote it', async () => {
    const { page } = await openWorkbench();

    await openCircle(page, drawing.replace('\nneeds', '\npartial 2\nneeds'), 'Draw');

    expect(await readUntil(async () => (await readLines(page)).includes('more to come'), false)).toBe(false);
}, testTimeoutMs);

test("open document is read again once after its file's first complete listing and keeps the cursor and the scroll position", async () => {
    const { page } = await openWorkbench();
    const strings = Array.from({ length: 60 }, (_, index) => ` string ${index}\n`).join('');
    const growing = `fake\nclass First\n${strings} uses growing.fake|Second\nlater 7 class Second\n`;
    await dropAndWait(page, { 'growing.fake': growing, 'other.fake': 'fake\nclass Other\n' });
    await expandRows(page, 'growing.fake', 'other.fake');
    await findRow(page, 'Other').dblclick();
    await waitForTabs(page, 'About', 'Other.code');
    await findRow(page, 'First').dblclick();
    await waitForTabs(page, 'About', 'Other.code', 'First.code');
    await page.locator('.editor-group-container.active .view-line').first().click();
    await page.keyboard.press('Control+End');
    const readView = async () => ({ lines: await readLines(page), cursor: await readCursor(page), tabs: await readTabs(page) });
    // the last line is empty, after the lines of the class, its strings and the used symbol
    await readUntil(() => readCursor(page), 'Ln 63, Col 1');
    // the color of a method, which the fake engine writes for a symbol that isn't listed
    expect(await readUntil(() => readWordColor(page, 'uses Second', 'Second'), '#dcd2a5')).toBe('#dcd2a5');
    const before = await readView();

    expect(await readUntil(() => readWordColor(page, 'uses Second', 'Second'), '#56c9a2')).toBe('#56c9a2');
    // waits because the page lists a file that is still partial again after a second
    await Bun.sleep(1500);

    expect(before.cursor).toBe('Ln 63, Col 1');
    expect(await readView()).toEqual(before);
    // reads both documents once, then `First.code` again
    expect(await countEngineCalls(page, 'read')).toBe(3);
}, testTimeoutMs);

test("document that closes before its file's first complete listing isn't read again, and shows the later symbols when it opens after", async () => {
    const { page } = await openWorkbench();
    const users = 'class First\n uses growing.fake|Third\nclass Second\n uses growing.fake|Third\n';
    await dropAndWait(page, { 'growing.fake': `fake\n${users}later 5 class Third\n` });
    await expandRows(page, 'growing.fake');
    await findRow(page, 'First').dblclick();
    await waitForTabs(page, 'About', 'First.code');
    await findRow(page, 'Second').dblclick();
    await waitForTabs(page, 'About', 'First.code', 'Second.code');
    await closeTab(page, 'First.code');
    await waitForTabs(page, 'About', 'Second.code');

    // the color of a class, which the used symbol has once the file's listing has it
    expect(await readUntil(() => readWordColor(page, 'uses Third', 'Third'), '#56c9a2')).toBe('#56c9a2');
    expect(await countEngineCalls(page, 'read')).toBe(3);

    await findRow(page, 'First').dblclick();
    await waitForTabs(page, 'About', 'Second.code', 'First.code');
    expect(await readUntil(() => readWordColor(page, 'uses Third', 'Third'), '#56c9a2')).toBe('#56c9a2');
    expect(await countEngineCalls(page, 'read')).toBe(4);
}, testTimeoutMs);

test('documents that open without a pause during the first complete listing show their own text and the later symbols', async () => {
    const { page, violations } = await openWorkbench();
    const names = Array.from({ length: 6 }, (_, index) => `Class${index}`);
    const users = names.map(name => `class ${name}\n uses growing.fake|Later\n`).join('');
    await dropAndWait(page, { 'growing.fake': `fake\n${users}later 3 class Later\n` });
    await expandRows(page, 'growing.fake');

    // clicks at the rows' places because the tree can draw another row in a row's element before the click gets there
    const places = await Promise.all(names.map(async name => (await findRow(page, name).boundingBox())!));

    let clicked = '';
    for (let index = 0; !(await findRow(page, 'Later').isVisible()); index++) {
        const { x, y, width, height } = places[index % names.length];
        clicked = names[index % names.length];
        await page.mouse.click(x + width / 2, y + height / 2);
    }

    await waitForTabs(page, 'About', `${clicked}.code`);
    const lines = [`class ${clicked}`, '    uses Later', ''];
    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
    expect(await readUntil(() => readWordColor(page, 'uses Later', 'Later'), '#56c9a2')).toBe('#56c9a2');
    expect(violations).toEqual([]);
}, testTimeoutMs);

test("Symbols view's progress strip runs without a break while the engine writes a document in parts", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'drawing.fake': drawing.replace('\nneeds', '\npartial 5\nneeds') });
    await expandRows(page, 'drawing.fake', 'Drawing', 'Circle');
    await readUntil(() => findProgressStrip(page).isVisible(), false);
    // counts each stop of the strip after the page sent the document's first read, which leaves out the workbench's own
    // stops when a row's click runs its command
    await page.evaluate(() => {
        const state = { stops: 0, wasRunning: false };
        Object.assign(window, { stripState: state });
        new MutationObserver(() => {
            const isRunning = document.querySelector('.pane .monaco-progress-container.active') !== null;
            const { methods } = (window as unknown as { engineCalls: { methods: string[] } }).engineCalls;
            state.stops += state.wasRunning && !isRunning && methods.includes('read') ? 1 : 0;
            state.wasRunning = isRunning;
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
    });

    await findRow(page, 'Draw').click();
    await readUntil(async () => (await readLines(page)).includes('more to come'), false);
    await readUntil(() => findProgressStrip(page).isVisible(), false);

    expect(await page.evaluate(() => (window as unknown as { stripState: { stops: number } }).stripState.stops)).toBe(1);
}, testTimeoutMs);

test("click on a nested type opens the outer type's document with the cursor on the nested type", async () => {
    const { page } = await openWorkbench();

    await openCircle(page, drawing, 'Color');

    expect(await readUntil(() => readCursor(page), 'Ln 9, Col 18')).toBe('Ln 9, Col 18');
}, testTimeoutMs);

test("class name and method name in a document have the theme's colors", async () => {
    const { page } = await openWorkbench();

    await openCircle(page, drawing, 'Draw');

    expect(await readUntil(() => readWordColor(page, 'class Circle', 'Circle'), '#56c9a2')).toBe('#56c9a2');
    expect(await readUntil(() => readWordColor(page, 'method Draw', 'Draw'), '#dcd2a5')).toBe('#dcd2a5');
}, testTimeoutMs);

test("document has the language of the engine's first view", async () => {
    const { page } = await openWorkbench();
    const views = [{ ...fakeManifest.views[0], language: 'fake-code' }];
    await page.route('**/engines/fake/manifest.json', route => route.fulfill({ json: { ...fakeManifest, views } }));
    await page.reload();
    await findOpenFilesButton(page).waitFor();

    await openCircle(page, drawing, 'Draw');

    await page.locator('.statusbar-item').filter({ hasText: /^fake-code$/ }).waitFor();
}, testTimeoutMs);

test("click on a namespace doesn't open a document", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'drawing.fake': drawing });
    await expandRows(page, 'drawing.fake');

    await findRow(page, 'Drawing').click();
    await expandRows(page, 'Drawing');
    await findRow(page, 'Circle').click();
    await waitForTabs(page, 'About', 'Circle.code');

    expect(await readTabs(page)).toEqual([aboutTab, { label: 'Circle.code', isPreview: true }]);
}, testTimeoutMs);

test("document shows the engine's error text with the cursor at the start when the engine refuses the document", async () => {
    const { page, violations } = await openWorkbench();
    await startTestEngine(page, { 'refusing.test': '' });

    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');

    const errorLines = ["The test engine can't write Listed's document in read 1."];
    expect(await readUntil(() => readLines(page), errorLines)).toEqual(errorLines);
    expect(await readUntil(() => readCursor(page), 'Ln 1, Col 1')).toBe('Ln 1, Col 1');
    expect(violations).toEqual([]);
}, testTimeoutMs);

test("click on a refused document's row reads the document again, after 1 read for the first click", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'refusing.test': '' });
    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');
    await readUntil(() => readCursor(page), 'Ln 1, Col 1');

    await findRow(page, 'Listed').click();

    const lines = ['refusing.test read 2', 'class Listed', ''];
    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
}, testTimeoutMs);

test("tab shows the document of the last click after an earlier click's slower read ends", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'early.test': '', 'late.test': '' });
    const lines = ['early.test read 1', 'class Listed', ''];
    await findListed(page, 0).click();
    await readUntil(() => readLines(page), lines);

    await findListed(page, 1).click();
    await waitForEngineCalls(page, 'read', 2);
    await findListed(page, 0).click();
    // waits for the late document's read because the late document would replace the early document then
    await waitForEngineReplies(page, 'read', 2);

    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
    expect(await readTabs(page)).toEqual([aboutTab, { label: 'Listed.code', isPreview: true }]);
}, testTimeoutMs);

test("click on a row opens the document's tab before the engine wrote the document, then shows the text, the cursor and the colors", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });

    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');
    const earlyLines = await readLines(page);
    const lines = await readUntil(() => readLines(page), ['late.test read 1', 'class Listed', '']);

    expect(earlyLines).toEqual(['']);
    expect(lines).toEqual(['late.test read 1', 'class Listed', '']);
    expect(await readUntil(() => readCursor(page), 'Ln 2, Col 7')).toBe('Ln 2, Col 7');
    expect(await readUntil(() => readWordColor(page, 'class Listed', 'Listed'), '#56c9a2')).toBe('#56c9a2');
    expect(await readTabs(page)).toEqual([aboutTab, { label: 'Listed.code', isPreview: true }]);
}, testTimeoutMs);

test("tab that closes before the engine wrote its document stays closed", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });

    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');
    await closeTab(page, 'Listed.code');
    await waitForEngineReplies(page, 'read');
    // waits for a tab that the read's end would open
    await Bun.sleep(500);

    expect(await readTabs(page)).toEqual([aboutTab]);
}, testTimeoutMs);

test("row's menu stays open when the clicked document's text arrives", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });
    const menuItem = page.getByRole('menuitem', { name: 'Show Ops to the Side' });

    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');
    await findRow(page, 'Listed').click({ button: 'right' });
    await menuItem.waitFor();

    expect(await readUntil(() => readCursor(page), 'Ln 2, Col 7')).toBe('Ln 2, Col 7');
    expect(await menuItem.isVisible()).toBe(true);
}, testTimeoutMs);

test("another tab stays in front when the clicked document's text arrives", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });

    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');
    await findTab(page, 'About').click();
    await waitForEngineReplies(page, 'read');
    // waits because a tab that comes to the front only does so after the engine's reply
    await Bun.sleep(500);

    expect(await readActiveTab(page)).toBe('About');
}, testTimeoutMs);

test("clicked document's text only arrives in the editor group of the document's tab", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });
    await runCommand(page, 'View: Split Editor Right');
    await waitForTabs(page, 'About', 'About');

    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'About', 'Listed.code');
    await findTab(page, 'About').first().click();
    await waitForEngineReplies(page, 'read');
    // waits because a second tab would only open after the engine's reply
    await Bun.sleep(500);

    expect((await readTabs(page)).map(({ label }) => label)).toEqual(['About', 'About', 'Listed.code']);
}, testTimeoutMs);

test("click on a row moves the cursor in the active editor group when another group shows the same document", async () => {
    const { page } = await openWorkbench();
    await openCircle(page, drawing, 'Draw');
    await runCommand(page, 'View: Split Editor Right');
    await waitForTabs(page, 'About', 'Circle.code', 'Circle.code');

    await findRow(page, 'Color').click();

    expect(await readUntil(() => readCursor(page), 'Ln 9, Col 18')).toBe('Ln 9, Col 18');
}, testTimeoutMs);

test("double-click on a row opens the document's kept tab before the engine wrote the document", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });

    await findRow(page, 'Listed').dblclick();
    await waitForTabs(page, 'About', 'Listed.code');
    const earlyLines = await readLines(page);
    const lines = ['late.test read 1', 'class Listed', ''];

    expect(earlyLines).toEqual(['']);
    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
    expect(await readTabs(page)).toEqual([aboutTab, { label: 'Listed.code', isPreview: false }]);
}, testTimeoutMs);

test("Symbols view's progress strip runs during a clicked row's read and stops after the document's tab opens", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });
    await readUntil(() => findProgressStrip(page).isVisible(), false);

    await findRow(page, 'Listed').click();
    const isRunning = await readUntil(() => findProgressStrip(page).isVisible(), true);
    await waitForTabs(page, 'About', 'Listed.code');

    expect(isRunning).toBe(true);
    expect(await readUntil(() => findProgressStrip(page).isVisible(), false)).toBe(false);
}, testTimeoutMs);

test("file that closes during its document's read doesn't get a tab", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '' });

    await findRow(page, 'Listed').click();
    await findRow(page, 'late.test').click();
    await page.keyboard.press('Delete');
    // waits for the document's read because the document's tab would open then
    await waitForEngineReplies(page, 'read');

    expect(await readTabs(page)).toEqual([aboutTab]);
}, testTimeoutMs);

test('close of a tab whose document the engine still writes sends cancel to the engine', async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'stuck.test': '' });
    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');
    // opens another file of the engine because the engine's files depend on each other, so the tab's document is read
    // again
    await dropFiles(page, { 'other.test': '' });
    await waitForEngineCalls(page, 'read', 2);

    await closeTab(page, 'Listed.code');

    expect(await readUntil(() => countEngineCancels(page), 1)).toBe(1);
}, testTimeoutMs);

test("click on a row while another file opens puts the cursor on the row's declaration", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'listed.test': '' });
    await dropFiles(page, { 'delayed.test': '' });
    await waitForEngineCalls(page, 'open', 2);

    await findRow(page, 'Listed').click();
    await waitForTabs(page, 'About', 'Listed.code');

    expect(await readUntil(() => readCursor(page), 'Ln 2, Col 7')).toBe('Ln 2, Col 7');
}, testTimeoutMs);

test("open document keeps its text while a file's close cancels the document's read", async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'late.test': '', 'other.test': '' });
    await findListed(page, 0).click();
    await readUntil(() => readLines(page), ['late.test read 1', 'class Listed', '']);
    await findRow(page, 'other.test').click();
    // opens a third file because the engine's files depend on each other, so the tab's document is read again
    await dropFiles(page, { 'third.test': '' });
    await waitForEngineCalls(page, 'read', 2);

    await page.keyboard.press('Delete');

    const firstLines = new Set<string>();
    const lines = ['late.test read 3', 'class Listed', ''];
    await readUntil(async () => {
        const read = await readLines(page);
        firstLines.add(read[0]);

        return read;
    }, lines);
    expect([...firstLines]).toEqual(['late.test read 1', 'late.test read 3']);
}, testTimeoutMs);

test('document is read again after its preview tab closes', async () => {
    const { page } = await openWorkbench();
    await startTestEngine(page, { 'first.test': '', 'second.test': '' });
    await findListed(page, 0).click();
    await readUntil(() => readLines(page), ['first.test read 1', 'class Listed', '']);
    await findListed(page, 1).click();
    await readUntil(() => readLines(page), ['second.test read 2', 'class Listed', '']);

    await findListed(page, 0).click();

    const lines = ['first.test read 3', 'class Listed', ''];
    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
}, testTimeoutMs);

test("open document gives a symbol the color of the symbol's kind once the symbol's file opens", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'user.fake': user });
    await expandRows(page, 'user.fake', 'N', 'User');
    await findRow(page, 'Run').click();
    await waitForTabs(page, 'About', 'User.code');
    await readUntil(() => readWordColor(page, 'method Run', 'Run'), '#dcd2a5');
    const interfaceColor = await readWordColor(page, 'interface Inner', 'Inner');
    const methodColor = await readWordColor(page, 'uses L.Thing', 'L.Thing');

    await dropFiles(page, { 'lib.fake': 'fake\nnamespace L\n public interface Thing\n' });

    expect(methodColor).not.toBe(interfaceColor);
    expect(await readUntil(() => readWordColor(page, 'uses L.Thing', 'L.Thing'), interfaceColor)).toBe(interfaceColor);
}, testTimeoutMs);

test("open document takes back a symbol's color once the symbol's file closes", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'user.fake': user });
    await expandRows(page, 'user.fake', 'N', 'User');
    await findRow(page, 'Run').click();
    await waitForTabs(page, 'About', 'User.code');
    await readUntil(() => readWordColor(page, 'method Run', 'Run'), '#dcd2a5');
    const interfaceColor = await readWordColor(page, 'interface Inner', 'Inner');
    const outsideColor = await readWordColor(page, 'uses L.Thing', 'L.Thing');
    await dropFiles(page, { 'lib.fake': 'fake\nnamespace L\n public interface Thing\n' });
    await readUntil(() => readWordColor(page, 'uses L.Thing', 'L.Thing'), interfaceColor);

    await findRow(page, 'lib.fake').click();
    await page.keyboard.press('Delete');

    expect(outsideColor).not.toBe(interfaceColor);
    expect(await readUntil(() => readWordColor(page, 'uses L.Thing', 'L.Thing'), outsideColor)).toBe(outsideColor);
}, testTimeoutMs);

test("closing a file closes the file's documents", async () => {
    const { page } = await openWorkbench();
    await openCircle(page, drawing, 'Draw');

    await findRow(page, 'drawing.fake').click();
    await page.keyboard.press('Delete');
    await waitForTabs(page, 'About');

    expect(await readTabs(page)).toEqual([aboutTab]);
}, testTimeoutMs);

test("document on a phone doesn't open the keyboard because its input is read-only", async () => {
    const { page } = await openWorkbench('dark', { hasTouch: true });

    await openCircle(page, drawing, 'Draw');

    const readOnlyInput = { element: 'TEXTAREA', isReadOnly: true };
    expect(await readUntil(() => readFocusedInput(page), readOnlyInput)).toEqual(readOnlyInput);
}, testTimeoutMs);
