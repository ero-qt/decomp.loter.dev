import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { closeDialog, readLines, readUntil, readWordColor, waitForTabs, writeSettings } from '../../shell/testing/editor-testing';
import { listOtherHostRequests, startWorkbench, testTimeoutMs } from '../../shell/testing/page-testing';
import { dropFiles, expandRows, findRow, readRowIcon } from '../../shell/testing/tree-testing';
import { fixture } from './fixture';

const openWorkbench = startWorkbench();
const drawing = await fixture.file.bytes();
// the start of the class codicon's path, which the icon of a class's row draws
const classIconPath = 'M13.2069 10.4999';
const mainLine = 'public final class Main {';
const javaWorker = /\/engines\/java\/worker\.js$/;
// the worker that the workbench starts for its editors, like for the links in a document
const editorWorker = /\/assets\/editor\.worker-[^/]+\.js$/;
const vineflowerChunk = /\/engines\/java\/vf\.runtime-[^/]+\.js$/;

// picks the item with the keyboard once the menu shows the item as focused because the menu can miss an early click
async function pickMenuItem(page: Page, label: string) {
    await page.getByRole('menuitem', { name: label }).hover();
    await page.locator('.context-view .action-item.focused').filter({ hasText: label }).waitFor();
    await page.keyboard.press('Enter');
}

// drops `drawing.jar` and opens `Main.java` from the class's row
async function openMain(page: Page) {
    await dropFiles(page, { 'drawing.jar': drawing });
    await expandRows(page, 'drawing.jar', 'drawing');
    await findRow(page, 'Main').click();
    await waitForTabs(page, 'About', 'Main.java');
}

test("dropped JAR lists its packages and classes, and a click on a class opens the class's Java with the theme's class color", async () => {
    const { page, violations, requests } = await openWorkbench();

    await openMain(page);

    expect(await readRowIcon(page, 'Main')).toContain(classIconPath);
    expect(await readUntil(async () => (await readLines(page)).includes(mainLine), true)).toBe(true);
    expect(await readUntil(() => readWordColor(page, mainLine, 'Main'), '#56c9a2')).toBe('#56c9a2');
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs);

test('empty super() calls turned on in the settings write the open Java document again', async () => {
    const { page } = await openWorkbench();
    await openMain(page);
    const readSuperCalls = async () => (await readLines(page)).filter(line => line.trim() === 'super();');
    expect(await readUntil(async () => (await readLines(page)).includes(mainLine), true)).toBe(true);
    expect(await readSuperCalls()).toEqual([]);

    await writeSettings(page, '"decompiler.java.hideEmptySuper": false');
    await closeDialog(page);

    expect(await readUntil(async () => (await readSuperCalls()).length > 0, true)).toBe(true);
}, testTimeoutMs);

test('a Tab Size of 2 in the settings indents the open Java document with 2 spaces for each level', async () => {
    const { page } = await openWorkbench();
    await openMain(page);
    const readClassify = async () => (await readLines(page)).filter(line => /classify|area/.test(line));
    const signature = 'public static String classify(Shape shape) {';
    const statement = 'return shape.area() > 10.0 ? "large" : "small";';
    const defaultLines = [`    ${signature}`, `        ${statement}`];
    expect(await readUntil(readClassify, defaultLines)).toEqual(defaultLines);

    await writeSettings(page, '"editor.tabSize": 2');
    await closeDialog(page);

    const expected = [`  ${signature}`, `    ${statement}`];
    expect(await readUntil(readClassify, expected)).toEqual(expected);
}, testTimeoutMs);

test("Java's keywords, strings and numbers have the theme's colors from the Java grammar", async () => {
    const { page, violations } = await openWorkbench();

    await openMain(page);

    expect(await readUntil(() => readWordColor(page, mainLine, 'public'), '#609fd2')).toBe('#609fd2');
    expect(await readUntil(() => readWordColor(page, '"large"', '"large"'), '#c7988b')).toBe('#c7988b');
    expect(await readUntil(() => readWordColor(page, '10.0 ?', '10.0'), '#deb684')).toBe('#deb684');
    expect(violations).toEqual([]);
}, testTimeoutMs);

test(
    'workbench loads the Java grammar and its wasm once a Java file opens, without a worker for the colors, and Vineflower only for a Java document',
    async () => {
        const { page, requests } = await openWorkbench();
        const startRequests = [...requests];

        await dropFiles(page, { 'drawing.jar': drawing });
        await expandRows(page, 'drawing.jar', 'drawing');
        const isGrammarLoaded = await readUntil(async () => requests.some(url => /java\.tmLanguage/.test(url)), true);
        const listedRequests = [...requests];

        await findRow(page, 'Main').click();
        await waitForTabs(page, 'About', 'Main.java');
        await readUntil(() => readWordColor(page, mainLine, 'public'), '#609fd2');
        const workers = page.workers().map(worker => worker.url());
        const grammar = requests.filter(url => /java\.tmLanguage|onig/.test(url));
        const vineflower = requests.filter(url => vineflowerChunk.test(url));

        expect(workers.filter(url => javaWorker.test(url))).toHaveLength(1);
        expect(workers.filter(url => !javaWorker.test(url) && !editorWorker.test(url))).toEqual([]);
        expect(grammar.length).toBeGreaterThanOrEqual(2);
        expect(isGrammarLoaded).toBe(true);
        expect(vineflower).toHaveLength(1);
        expect(listedRequests.filter(url => vineflower.includes(url))).toEqual([]);
        expect(startRequests.filter(url => [...workers, ...grammar].includes(url))).toEqual([]);
    },
    testTimeoutMs,
);

test("Show Bytecode to the Side in Named's menu opens Named.bytecode beside Named.java with the theme's instruction and keyword colors", async () => {
    const { page, violations, requests } = await openWorkbench();
    await dropFiles(page, { 'drawing.jar': drawing });
    await expandRows(page, 'drawing.jar', 'drawing');
    await findRow(page, 'Named').click();
    await waitForTabs(page, 'About', 'Named.java');

    await findRow(page, 'Named').click({ button: 'right' });
    await pickMenuItem(page, 'Show Bytecode to the Side');
    const bytecodeTab = page.locator('.tab .label-name').getByText('Named.bytecode', { exact: true });
    await bytecodeTab.waitFor();
    await page.locator('.editor-group-container').filter({ has: bytecodeTab }).locator('.view-line').first().click();
    const callLine = 'invokevirtual java/lang/String toLowerCase';

    expect(await readUntil(() => readWordColor(page, callLine, 'invokevirtual'), '#d48aad')).toBe('#d48aad');
    expect(await readUntil(() => readWordColor(page, 'interface Named', 'interface'), '#609fd2')).toBe('#609fd2');
    expect(requests.filter(url => /bytecode\.tmLanguage/.test(url)).length).toBeGreaterThanOrEqual(1);
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs * 2);
