import type { Engine } from '#contract/engine';
import { fakeManifest } from '#contract/fake';
import { engineIndexPath, type SettingsSection } from '#contract/manifest';
import { defaultMemberOrder, type MemberOrder } from '#contract/rows';
import type { WorkerRequest } from '#contract/serve';
import { expect, spyOn, test } from 'bun:test';
import type { Page } from 'playwright';
import type { workspace } from 'vscode';
import type { OpenFile } from '../files/files';
import { closeDialog, openCircle, readLines, readTabs, readUntil, waitForTabs, writeSettings } from '../testing/editor-testing';
import {
    countEngineCalls,
    findOpenFilesButton,
    findSiteFile,
    readStoredUserFile,
    runCommand,
    startWorkbench,
    testTimeoutMs,
    waitForEngineReplies,
} from '../testing/page-testing';
import { dropFiles, expandRows, findPaneHeader, findRow, findRows, readRowTexts, readSelectedRows, startWithEngines } from '../testing/tree-testing';
import type { SiteEngine } from './engines';
import { configureEngines, followMemberOrder } from './settings';

const drawing = 'fake\nnamespace Drawing\n public class Circle\n  public method Area\n';
const csharpSettings: SettingsSection = {
    id: 'c#',
    title: 'C#',
    properties: {
        yieldReturn: { type: 'boolean', default: true, description: 'Decompile enumerators.' },
        asyncAwait: { type: 'boolean', default: false, description: 'Decompile async methods.' },
    },
};

const lineSettings: SettingsSection = {
    id: 'lines',
    title: 'Lines',
    properties: { lineLength: { type: 'integer', default: 160, description: 'The line length.' } },
};

const versionSettings: SettingsSection = {
    id: 'versions',
    title: 'Versions',
    properties: {
        languageVersion: { type: 'string', default: 'C# 9', enum: ['C# 8', 'C# 9', 'C# 10'], description: 'The version of C#.' },
    },
};

// serves an engine that writes the values of its settings into the document of the class `Settings`
function serveSettingsEngine() {
    let settings = '';

    onmessage = function ({ data }: MessageEvent<WorkerRequest>) {
        // ignores a cancel message because the engine finishes each call
        if ('cancel' in data) {
            return;
        }
        if (data.method === 'configure') {
            settings = JSON.stringify(data.args[0]);
        }

        // method -> the method's value
        const values: Record<string, unknown> = {
            claims: true,
            // the class `Settings` with the modifier `document`
            list: { values: new Int32Array([1, 32, -1, 1, 0]), names: ['Settings'], details: [''], note: '', missingFiles: [] },
            // the token `Settings` with the kind `class` and the modifier `declaration`
            read: { text: `Settings ${settings}\n`, tokens: new Int32Array([0, 8, 1, 16, 0]), targets: ['1:1'], locals: [] },
            listStrings: [],
        };
        postMessage({ reply: { value: values[data.method] } });
    };

    postMessage({ ready: true });
}

// the member order settings and the fake engine's setting
const decompilerSettings = {
    sections: ['Extensions (3)', 'Decompiler (3)', 'Fake (1)'],
    titles: ['Decompiler: Member Order', 'Decompiler: Sort Members', 'Decompiler › Fake: Shout'],
};

const openWorkbench = startWorkbench();

function findFontSizeSetting(page: Page) {
    return page.getByRole('dialog', { name: 'Settings' }).locator('.setting-item').filter({ hasText: 'Editor: Font Size' }).first();
}

function findFontSizeInput(page: Page) {
    return findFontSizeSetting(page).locator('input').first();
}

// opens the workbench with only the fake engine because the Settings editor also shows the settings of other engines
async function openWithFakeEngine() {
    const opened = await openWorkbench();
    await startWithEngines(opened.page, { fake: null });

    return opened;
}

async function openSettings(page: Page) {
    await page.keyboard.press('Control+,');
    await findFontSizeInput(page).waitFor();
}

// creates a stand-in for `vscode.workspace` that reads the settings from `stored`, by their keys, and a function that
// calls the listeners for a change
function createConfiguration(stored: Record<string, unknown>) {
    const listeners: (() => void)[] = [];
    const configuration = {
        getConfiguration: (section: string) => ({ get: (name: string) => stored[`${section}.${name}`] }),
        onDidChangeConfiguration: (listener: () => void) => listeners.push(listener),
    } as unknown as typeof workspace;

    return { configuration, reportChange: () => listeners.forEach(listen => listen()) };
}

// configures an engine that has the settings and returns the values that the engine got
function configureWithStored(settings: SettingsSection, stored: Record<string, unknown>) {
    const calls: Record<string, unknown>[] = [];
    const engine: Pick<Engine, 'configure'> = { configure: async values => void calls.push(values) };

    configureEngines(
        [{ manifest: { ...fakeManifest, settings }, engine: engine as Engine }],
        createConfiguration(stored).configuration,
        { files: [], refreshFiles: () => undefined },
        { readFilesAgain: () => undefined },
    );

    return calls;
}

// opens the Settings editor with only the decompiler's settings
async function openEngineSettings(page: Page) {
    await openSettings(page);
    await page.keyboard.insertText('@id:decompiler.*');
    await findFontSizeSetting(page).waitFor({ state: 'detached' });
}

// reads the entries of the Settings editor's tree, each with its settings' count, and the titles of the shown settings
async function readSettings(page: Page, editor = page.getByRole('dialog', { name: 'Settings' })) {
    return {
        sections: await editor.locator('.settings-toc-container .monaco-list-row').allTextContents(),
        titles: await editor.locator('.setting-item-title').allTextContents(),
    };
}

// opens the document with the values that the engine of `serveSettingsEngine` got
async function openSettingsDocument(page: Page, fileName: string) {
    await dropFiles(page, { [fileName]: '' });
    await expandRows(page, fileName);
    await findRow(page, 'Settings').click();
}

async function expectSettings(page: Page, values: Record<string, unknown>) {
    const lines = [`Settings ${JSON.stringify(values)}`, ''];
    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
}

// opens the document of an engine that writes the values of its integer setting and waits for the default
async function openLineSettingsDocument(page: Page) {
    await startWithEngines(page, { lines: { extensions: ['.lines'], settings: lineSettings, serve: serveSettingsEngine } });
    await openSettingsDocument(page, 'text.lines');
    await expectLineLength(page, 160);
}

async function expectLineLength(page: Page, lineLength: number) {
    await expectSettings(page, { lineLength });
}

// opens the document of an engine that writes the value of its string setting and waits for the default
async function openVersionSettingsDocument(page: Page) {
    await startWithEngines(page, { versions: { extensions: ['.versions'], settings: versionSettings, serve: serveSettingsEngine } });
    await openSettingsDocument(page, 'text.versions');
    await expectSettings(page, { languageVersion: 'C# 9' });
}

// opens the Settings editor with a query that only finds the font size
async function openFontSizeSettings(page: Page) {
    await openSettings(page);
    await page.keyboard.insertText('@id:editor.fontSize');
    const titles = ['Editor: Font Size'];
    expect(await readUntil(async () => (await readSettings(page)).titles, titles)).toEqual(titles);
}

async function clickGearButton(page: Page) {
    // moves the mouse over the title because the workbench only shows the buttons then
    await findPaneHeader(page, 'Symbols').hover();
    await page.getByRole('button', { name: 'Open Decompiler Settings' }).click();
}

// turns the fake engine's setting on and waits until the workbench stored it
async function turnOnShout(page: Page) {
    await openEngineSettings(page);
    await page.getByRole('checkbox', { name: /shout/i }).click();
    const isStored = async () => (await readStoredUserFile(page, '/User/settings.json'))?.includes('"decompiler.fake.shout": true') ?? false;
    await readUntil(isStored, true);
}

test('Ctrl+, opens the Settings editor, whose font size changed to 20 stays after a reload', async () => {
    const { page } = await openWorkbench();
    await openSettings(page);

    await findFontSizeInput(page).fill('20');
    await page.keyboard.press('Tab');
    // only reloads after the workbench stored the setting because the Settings editor writes it after a short delay
    const storedSize = async () => (await readStoredUserFile(page, '/User/settings.json'))?.includes('"editor.fontSize": 20') ?? false;
    await readUntil(storedSize, true);
    await page.reload();
    await findOpenFilesButton(page).waitFor();
    await openSettings(page);

    expect(await findFontSizeInput(page).inputValue()).toBe('20');
}, testTimeoutMs);

test('JSON editor of the user settings takes typed text on a phone', async () => {
    const { page } = await openWorkbench('dark', { hasTouch: true });
    await runCommand(page, 'Preferences: Open User Settings (JSON)');
    await page.getByRole('dialog').locator('.view-line').first().click();

    await page.keyboard.press('Control+A');
    await page.keyboard.type('typed text');

    expect(await readUntil(() => readLines(page), ['typed text'])).toEqual(['typed text']);
}, testTimeoutMs);

test("Settings editor lists the member order settings, then the engines' settings in the order of the engines and their manifests", async () => {
    const { page } = await openWorkbench();
    // makes room for every setting because the Settings editor only draws the settings in view
    await page.setViewportSize({ width: 1280, height: 1200 });
    await startWithEngines(page, { fake: null, csharp: { extensions: ['.dll'], settings: csharpSettings } });
    await openEngineSettings(page);

    const expected = {
        sections: ['Extensions (5)', 'Decompiler (5)', 'Fake (1)', 'C# (2)'],
        titles: [
            'Decompiler: Member Order',
            'Decompiler: Sort Members',
            'Decompiler › Fake: Shout',
            'Decompiler › C#: Yield Return',
            'Decompiler › C#: Async Await',
        ],
    };
    expect(await readUntil(() => readSettings(page), expected)).toEqual(expected);
}, testTimeoutMs);

test("Settings editor lists the options of the site's languages in the order of the site's engines", async () => {
    const { page } = await openWorkbench();
    // leaves out the fake engine, which the test server adds to the site's engines
    const engineIds: string[] = await findSiteFile(`/${engineIndexPath}`).json();
    await startWithEngines(page, Object.fromEntries(engineIds.map(id => [id, null])));
    await openEngineSettings(page);

    const expected = {
        sections: ['Extensions (16)', 'Decompiler (16)', 'C# (8)', 'GameMaker (4)', 'Java (2)'],
        // the settings that the editor draws without scrolling
        titles: ['Decompiler: Member Order', 'Decompiler: Sort Members', 'Decompiler › C#: Language Version'],
    };
    expect(await readUntil(() => readSettings(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('Settings editor only lists the member order settings when no engine has settings', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { csharp: { extensions: ['.dll'] } });
    await openEngineSettings(page);

    const expected = {
        sections: ['Extensions (2)', 'Decompiler (2)'],
        titles: ['Decompiler: Member Order', 'Decompiler: Sort Members'],
    };
    expect(await readUntil(() => readSettings(page), expected)).toEqual(expected);
}, testTimeoutMs);

test("gear button of the Symbols view opens the Settings editor with only the decompiler's settings", async () => {
    const { page } = await openWithFakeEngine();

    await clickGearButton(page);

    expect(await readUntil(() => readSettings(page), decompilerSettings)).toEqual(decompilerSettings);
}, testTimeoutMs);

test("gear button shows the decompiler's settings after the Settings editor closed with another query", async () => {
    const { page } = await openWithFakeEngine();
    await openFontSizeSettings(page);
    await closeDialog(page);

    await clickGearButton(page);

    expect(await readUntil(() => readSettings(page), decompilerSettings)).toEqual(decompilerSettings);
}, testTimeoutMs);

test("Preferences: Open Decompiler Settings shows the decompiler's settings beside a tab of the Settings editor with another query", async () => {
    const { page } = await openWithFakeEngine();
    await openFontSizeSettings(page);
    await page.getByRole('button', { name: 'Open Modal Editor in Main Window' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await runCommand(page, 'Preferences: Open Decompiler Settings');

    expect(await readUntil(() => readSettings(page), decompilerSettings)).toEqual(decompilerSettings);
}, testTimeoutMs);

test("gear button shows the decompiler's settings in the open tab of the Settings editor with another query", async () => {
    const { page } = await openWithFakeEngine();
    // hides the status bar too because the test then sees when the workbench applied the settings
    await writeSettings(page, '"workbench.editor.useModal": "off", "workbench.statusBar.visible": false');
    await page.locator('[id="workbench.parts.statusbar"]').waitFor({ state: 'hidden' });
    await closeDialog(page);
    const editor = page.locator('[id="workbench.parts.editor"] .settings-editor');
    await clickGearButton(page);
    expect(await readUntil(() => readSettings(page, editor), decompilerSettings)).toEqual(decompilerSettings);

    await page.keyboard.press('Control+A');
    await page.keyboard.insertText('@id:editor.fontSize');
    const titles = ['Editor: Font Size'];
    expect(await readUntil(async () => (await readSettings(page, editor)).titles, titles)).toEqual(titles);
    await clickGearButton(page);

    expect(await readUntil(() => readSettings(page, editor), decompilerSettings)).toEqual(decompilerSettings);
    await waitForTabs(page, 'About', 'Settings');
}, testTimeoutMs);

test('gear button stands between the search button and Collapse All, also with an open file', async () => {
    const { page } = await openWorkbench();
    const header = findPaneHeader(page, 'Symbols');
    const readLastButtons = async () => {
        await header.hover();
        const labels = await header.locator('.action-label').evaluateAll(buttons => buttons.map(button => button.ariaLabel));

        return labels.slice(-3);
    };
    const expected = ['Search Symbols and Strings... (Ctrl+Shift+F)', 'Open Decompiler Settings', 'Collapse All'];
    expect(await readUntil(readLastButtons, expected)).toEqual(expected);

    await openCircle(page, drawing, 'Area');

    expect(await readUntil(readLastButtons, expected)).toEqual(expected);
}, testTimeoutMs);

test('a changed setting applies to a file that opens after it', async () => {
    const { page } = await openWithFakeEngine();
    await turnOnShout(page);
    await page.keyboard.press('Escape');
    await openCircle(page, drawing, 'Area');

    const expected = ['public class CIRCLE', '    public method AREA', ''];
    expect(await readUntil(() => readLines(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('a changed setting writes the open document again and keeps the expanded rows', async () => {
    const { page } = await openWithFakeEngine();
    await openCircle(page, drawing, 'Area');
    const lines = ['public class Circle', '    public method Area', ''];
    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
    const tabs = await readTabs(page);

    await turnOnShout(page);
    await page.keyboard.press('Escape');

    const expected = ['public class CIRCLE', '    public method AREA', ''];
    expect(await readUntil(() => readLines(page), expected)).toEqual(expected);
    // waits for the second listing because the Symbols view draws the rows again after it
    await waitForEngineReplies(page, 'list', 2);
    expect(await readRowTexts(page)).toEqual(['drawing.fake', 'Drawing', 'Circle', 'Area']);
    expect(await readTabs(page)).toEqual(tabs);
}, testTimeoutMs);

test('a setting stays after a reload and applies to the first file', async () => {
    const { page } = await openWithFakeEngine();
    await turnOnShout(page);
    await page.reload();
    await findOpenFilesButton(page).waitFor();
    await openCircle(page, drawing, 'Area');

    const expected = ['public class CIRCLE', '    public method AREA', ''];
    expect(await readUntil(() => readLines(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('a number typed into the Settings editor reaches the engine of an integer setting', async () => {
    const { page } = await openWorkbench();
    await openLineSettingsDocument(page);

    await openEngineSettings(page);
    const input = page.locator('.setting-item').filter({ hasText: 'Decompiler › Lines: Line Length' }).getByRole('spinbutton');
    expect(await input.inputValue()).toBe('160');
    // types without a delay because the engine has to get the whole number when the keys come faster than its calls
    await input.fill('');
    await input.pressSequentially('8012');
    // only closes the editor after the workbench stored the number because the editor writes it after a short delay
    const isStored = async () => (await readStoredUserFile(page, '/User/settings.json'))?.includes('"decompiler.lines.lineLength": 8012') ?? false;
    await readUntil(isStored, true);
    await closeDialog(page);

    await expectLineLength(page, 8012);
}, testTimeoutMs);

test.each(['80.5', '"80"'])("an integer setting changed to %s in settings.json counts as the setting's default", async value => {
    const { page } = await openWorkbench();
    await openLineSettingsDocument(page);
    await writeSettings(page, '"decompiler.lines.lineLength": 80');
    await closeDialog(page);
    await expectLineLength(page, 80);

    await writeSettings(page, `"decompiler.lines.lineLength": ${value}`);
    await closeDialog(page);

    await expectLineLength(page, 160);
}, testTimeoutMs);

test('a value picked from the dropdown of a string setting reaches the engine and stays after a reload', async () => {
    const { page } = await openWorkbench();
    // makes room for the whole setting because the Settings editor otherwise scrolls to it, which closes the dropdown
    await page.setViewportSize({ width: 1280, height: 1200 });
    await openVersionSettingsDocument(page);

    await openEngineSettings(page);
    await page.locator('.setting-item').filter({ hasText: 'Decompiler › Versions: Language Version' }).getByRole('combobox').click();
    const options = page.locator('.select-box-dropdown-list-container .option-text');
    const values = ['C# 8', 'C# 9', 'C# 10'];
    expect(await readUntil(() => options.allTextContents(), values)).toEqual(values);
    await options.filter({ hasText: 'C# 10' }).click();
    // only reloads after the workbench stored the value because the editor writes it after a short delay
    const storedText = '"decompiler.versions.languageVersion": "C# 10"';
    await readUntil(async () => (await readStoredUserFile(page, '/User/settings.json'))?.includes(storedText) ?? false, true);
    await closeDialog(page);
    await expectSettings(page, { languageVersion: 'C# 10' });

    await page.reload();
    await findOpenFilesButton(page).waitFor();
    await openSettingsDocument(page, 'text.versions');

    await expectSettings(page, { languageVersion: 'C# 10' });
}, testTimeoutMs);

test("a string setting changed in settings.json to a value that isn't in the list counts as the setting's default", async () => {
    const { page } = await openWorkbench();
    await openVersionSettingsDocument(page);
    await writeSettings(page, '"decompiler.versions.languageVersion": "C# 10"');
    await closeDialog(page);
    await expectSettings(page, { languageVersion: 'C# 10' });

    await writeSettings(page, '"decompiler.versions.languageVersion": "C# 7"');
    await closeDialog(page);

    await expectSettings(page, { languageVersion: 'C# 9' });
}, testTimeoutMs);

test('a setting with # in its key, changed in settings.json, applies to a file that opens beside an open file', async () => {
    const { page } = await openWorkbench();
    const settings: SettingsSection = { ...fakeManifest.settings!, id: 'c#', title: 'C#' };
    await startWithEngines(page, { fake: { extensions: ['.fake'], settings } });
    await openCircle(page, drawing, 'Area');

    await writeSettings(page, '"decompiler.c#.shout": true');
    await closeDialog(page);
    await dropFiles(page, { 'shapes.fake': 'fake\nnamespace Shapes\n public class Square\n  public method Rotate\n' });
    await expandRows(page, 'shapes.fake', 'Shapes', 'Square');
    await findRow(page, 'Rotate').click();

    const expected = ['public class SQUARE', '    public method ROTATE', ''];
    expect(await readUntil(() => readLines(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('a changed member order reorders the rows of an open file and keeps the expanded rows and the selected row', async () => {
    const { page } = await openWorkbench();
    const members = '  public field radius\n  public method Draw\n  public method Area\n';
    await openCircle(page, `fake\nnamespace Drawing\n public class Circle\n${members}`, 'Area');
    expect(await readRowTexts(page)).toEqual(['drawing.fake', 'Drawing', 'Circle', 'radius', 'Area', 'Draw']);
    const countCalls = () => Promise.all(['list', 'read'].map(method => countEngineCalls(page, method)));
    const calls = await countCalls();

    await writeSettings(page, '"decompiler.sortMembers": "file", "decompiler.memberOrder": ["methods"]');

    const expected = ['drawing.fake', 'Drawing', 'Circle', 'Draw', 'Area', 'radius'];
    expect(await readUntil(() => readRowTexts(page), expected)).toEqual(expected);
    await closeDialog(page);
    expect(await readSelectedRows(page)).toEqual(['Area']);
    expect(await countCalls()).toEqual(calls);
}, testTimeoutMs);

test("a changed member order reads the open document of an engine with `sortsMembers` again and doesn't list the file again", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { fake: { extensions: ['.fake'], sortsMembers: true } });
    await openCircle(page, drawing, 'Area');
    await waitForEngineReplies(page, 'read');
    const [listCount, readCount] = await Promise.all(['list', 'read'].map(method => countEngineCalls(page, method)));

    await writeSettings(page, '"decompiler.memberOrder": ["methods"]');
    await waitForEngineReplies(page, 'read', readCount + 1);

    expect(await countEngineCalls(page, 'list')).toBe(listCount);
}, testTimeoutMs);

test('a changed member order keeps the expanded and the selected row beside rows with the same name', async () => {
    const { page } = await openWorkbench();
    const members = '  public class size\n   public method Inner\n  public field size int\n  public method size ()\n  public method Area\n';
    await openCircle(page, `fake\nnamespace Drawing\n public class Circle\n${members}`, 'Area');
    await expandRows(page, 'size');
    await findRows(page).filter({ hasText: 'int' }).click();
    expect(await readRowTexts(page)).toEqual(['drawing.fake', 'Drawing', 'Circle', 'size', 'Inner', 'size int', 'Area', 'size ()']);

    await writeSettings(page, '"decompiler.memberOrder": ["methods", "fields"]');

    const expected = ['drawing.fake', 'Drawing', 'Circle', 'Area', 'size ()', 'size int', 'size', 'Inner'];
    expect(await readUntil(() => readRowTexts(page), expected)).toEqual(expected);
    const selected = findRows(page).and(page.locator('[aria-selected="true"]'));
    expect(await selected.locator('.label-description').allTextContents()).toEqual(['int']);
}, testTimeoutMs);

test('a type whose rows are collapsed during a change of the member order shows them in the new order', async () => {
    const { page } = await openWorkbench();
    const members = '  public field radius\n  public method Draw\n  public method Area\n';
    await openCircle(page, `fake\nnamespace Drawing\n public class Circle\n${members}`, 'Area');
    await findRow(page, 'Circle').locator('.monaco-tl-twistie').click();
    await findRow(page, 'Area').waitFor({ state: 'detached' });

    await writeSettings(page, '"decompiler.sortMembers": "file", "decompiler.memberOrder": ["methods"]');
    await closeDialog(page);
    await expandRows(page, 'Circle');

    const expected = ['drawing.fake', 'Drawing', 'Circle', 'Draw', 'Area', 'radius'];
    expect(await readUntil(() => readRowTexts(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('a member group dragged to the top in the Settings editor comes first in the Symbols view, also after a reload', async () => {
    const { page } = await openWorkbench();
    const text = 'fake\nnamespace Drawing\n public class Circle\n  public field radius\n  public method Area\n';
    await openCircle(page, text, 'Area');
    await openEngineSettings(page);

    const groups = page.getByRole('dialog', { name: 'Settings' }).locator('.setting-list-row');
    // sends the drag's events because the headless browser doesn't start a drag for the mouse
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await groups.filter({ hasText: 'methods' }).dispatchEvent('dragstart', { dataTransfer });
    await groups.first().dispatchEvent('dragover', { dataTransfer });
    await groups.first().dispatchEvent('drop', { dataTransfer });

    const expected = ['drawing.fake', 'Drawing', 'Circle', 'Area', 'radius'];
    expect(await readUntil(() => readRowTexts(page), expected)).toEqual(expected);
    // waits for the stored order because the reload could otherwise come before it
    await readUntil(async () => (await readStoredUserFile(page, '/User/settings.json'))?.includes('memberOrder'), true);

    await page.reload();
    await findOpenFilesButton(page).waitFor();
    await openCircle(page, text, 'Area');

    expect(await readRowTexts(page)).toEqual(expected);
}, testTimeoutMs);

test.each<[memberOrder: unknown, groups: MemberOrder['groups']]>([
    [
        ['methods', 'fields', 'constructors', 'events', 'nested types'],
        ['methods', 'fields', 'constructors', 'events', 'nested types', 'properties'],
    ],
    [
        ['events', 'methods', 'events'],
        ['events', 'methods', 'nested types', 'fields', 'constructors', 'properties'],
    ],
    [
        ['indexers', 1, 'fields'],
        ['fields', 'nested types', 'constructors', 'properties', 'events', 'methods'],
    ],
    [[], defaultMemberOrder.groups],
    ['methods', defaultMemberOrder.groups],
    [undefined, defaultMemberOrder.groups],
])('the stored member order %j gives the order %j', (memberOrder, groups) => {
    const orders: MemberOrder[] = [];

    followMemberOrder(createConfiguration({ 'decompiler.memberOrder': memberOrder }).configuration, order => orders.push(order));

    expect(orders).toEqual([{ groups, sort: 'name' }]);
});

test("a stored `sortMembers` that isn't 'file' sorts by name and a change of another setting keeps the order", () => {
    const stored: Record<string, unknown> = { 'decompiler.sortMembers': 'size' };
    const { configuration, reportChange } = createConfiguration(stored);
    const sorts: MemberOrder['sort'][] = [];

    followMemberOrder(configuration, ({ sort }) => sorts.push(sort));
    reportChange();
    stored['decompiler.sortMembers'] = 'file';
    reportChange();

    expect(sorts).toEqual(['name', 'file']);
});

test('an engine gets its changed settings before its files refresh, with the default for a value of the wrong type', () => {
    const stored: Record<string, unknown> = { 'decompiler.fake.shout': 'yes', 'decompiler.c#.asyncAwait': true };
    const { configuration, reportChange } = createConfiguration(stored);
    const calls: [id: string, values: Record<string, unknown> | 'refresh'][] = [];
    const openFiles = { files: [], refreshFiles: ({ manifest }: SiteEngine) => void calls.push([manifest.id, 'refresh']) };
    const engines = [fakeManifest, { ...fakeManifest, id: 'csharp', settings: csharpSettings }].map(manifest => {
        const engine: Pick<Engine, 'configure'> = { configure: async values => void calls.push([manifest.id, values]) };

        return { manifest, engine: engine as Engine };
    });

    configureEngines(engines, configuration, openFiles, { readFilesAgain: () => undefined });

    expect(calls.splice(0)).toEqual([
        ['fake', { shout: false }],
        ['fake', 'refresh'],
        ['csharp', { yieldReturn: true, asyncAwait: true }],
        ['csharp', 'refresh'],
    ]);

    stored['decompiler.c#.asyncAwait'] = 1;
    reportChange();

    expect(calls).toEqual([['csharp', { yieldReturn: true, asyncAwait: false }], ['csharp', 'refresh']]);
});

test.each([
    ['C# 8', 'C# 8'],
    ['C# 7', 'C# 9'],
    ['c# 8', 'C# 9'],
    [8, 'C# 9'],
    [['C# 8'], 'C# 9'],
    [null, 'C# 9'],
    [undefined, 'C# 9'],
])('an engine with a string setting gets the stored value %p as %p', (value, expected) => {
    expect(configureWithStored(versionSettings, { 'decompiler.versions.languageVersion': value })).toEqual([{ languageVersion: expected }]);
});

test.each([
    ['80', 160],
    [80.5, 160],
    [NaN, 160],
    [Infinity, 160],
    [true, 160],
    [null, 160],
    [[80], 160],
    [0, 0],
    [-5, -5],
    [99999999999, 99999999999],
    [1e21, 1e21],
])('an engine with an integer setting gets the stored value %p as %p', (value, expected) => {
    expect(configureWithStored(lineSettings, { 'decompiler.lines.lineLength': value })).toEqual([{ lineLength: expected }]);
});

test("a string setting changed from its default to a value that isn't in the list doesn't configure the engine again", () => {
    const stored: Record<string, unknown> = { 'decompiler.versions.languageVersion': 'C# 9' };
    const { configuration, reportChange } = createConfiguration(stored);
    const calls: Record<string, unknown>[] = [];
    const engine: Pick<Engine, 'configure'> = { configure: async values => void calls.push(values) };
    const openFiles = { files: [], refreshFiles: () => undefined };
    const siteEngine = { manifest: { ...fakeManifest, settings: versionSettings }, engine: engine as Engine };
    configureEngines([siteEngine], configuration, openFiles, { readFilesAgain: () => undefined });

    stored['decompiler.versions.languageVersion'] = 'C# 7';
    reportChange();
    stored['decompiler.versions.languageVersion'] = 'C# 8';
    reportChange();

    expect(calls).toEqual([{ languageVersion: 'C# 9' }, { languageVersion: 'C# 8' }]);
});

test("a changed member order only reads an engine's open documents again and a changed setting of the engine refreshes its files", () => {
    const stored: Record<string, unknown> = {};
    const { configuration, reportChange } = createConfiguration(stored);
    const calls: [id: string, values: Record<string, unknown> | 'refresh' | 'read'][] = [];
    const engines = [
        { ...fakeManifest, id: 'settings' },
        { ...fakeManifest, id: 'sorted', sortsMembers: true, settings: undefined },
        { ...fakeManifest, id: 'both', sortsMembers: true },
        { ...fakeManifest, id: 'neither', settings: undefined },
    ].map(manifest => {
        const engine: Pick<Engine, 'configure'> = { configure: async values => void calls.push([manifest.id, values]) };

        return { manifest, engine: engine as Engine };
    });
    const openFiles = {
        files: engines.map(siteEngine => ({ siteEngine }) as OpenFile),
        refreshFiles: ({ manifest }: SiteEngine) => void calls.push([manifest.id, 'refresh']),
    };
    const documents = {
        readFilesAgain: (files: OpenFile[]) => files.forEach(({ siteEngine }) => calls.push([siteEngine!.manifest.id, 'read'])),
    };

    configureEngines(engines, configuration, openFiles, documents);

    expect(calls.splice(0).filter(([, call]) => typeof call === 'object')).toEqual([
        ['settings', { shout: false }],
        ['sorted', { memberOrder: defaultMemberOrder }],
        ['both', { shout: false, memberOrder: defaultMemberOrder }],
    ]);

    stored['decompiler.sortMembers'] = 'file';
    reportChange();

    const memberOrder: MemberOrder = { ...defaultMemberOrder, sort: 'file' };
    expect(calls.splice(0)).toEqual([
        ['sorted', { memberOrder }],
        ['sorted', 'read'],
        ['both', { shout: false, memberOrder }],
        ['both', 'read'],
    ]);

    stored['decompiler.fake.shout'] = true;
    reportChange();

    expect(calls.splice(0)).toEqual([
        ['settings', { shout: true }],
        ['settings', 'refresh'],
        ['both', { shout: true, memberOrder }],
        ['both', 'refresh'],
    ]);

    stored['decompiler.fake.shout'] = false;
    stored['decompiler.sortMembers'] = 'name';
    reportChange();

    expect(calls.slice(-2)).toEqual([['both', { shout: false, memberOrder: defaultMemberOrder }], ['both', 'refresh']]);
});

test('an engine whose `configure` fails gets the next change, with the error in the console', async () => {
    const stored: Record<string, unknown> = {};
    const { configuration, reportChange } = createConfiguration(stored);
    const calls: Record<string, unknown>[] = [];
    const failure = new Error('configure failed');
    const engine: Pick<Engine, 'configure'> = {
        configure: async values => {
            calls.push(values);
            throw failure;
        },
    };
    const consoleError = spyOn(console, 'error').mockImplementation(() => {});

    try {
        configureEngines(
            [{ manifest: fakeManifest, engine: engine as Engine }],
            configuration,
            { files: [], refreshFiles: () => undefined },
            { readFilesAgain: () => undefined },
        );
        stored['decompiler.fake.shout'] = true;
        reportChange();
        await Bun.sleep(0);

        expect(calls).toEqual([{ shout: false }, { shout: true }]);
        expect(consoleError.mock.calls).toEqual([[failure], [failure]]);
    } finally {
        consoleError.mockRestore();
    }
});
