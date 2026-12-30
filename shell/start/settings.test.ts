import type { Engine } from '#contract/engine';
import { fakeManifest } from '#contract/fake';
import type { SettingsSection } from '#contract/manifest';
import { expect, spyOn, test } from 'bun:test';
import type { Page } from 'playwright';
import type { workspace } from 'vscode';
import { openCircle, readLines, readTabs, readUntil } from '../testing/editor-testing';
import {
    findOpenFilesButton,
    readStoredUserFile,
    runCommand,
    startWorkbench,
    testTimeoutMs,
    waitForEngineReplies,
} from '../testing/page-testing';
import { dropFiles, expandRows, findRow, readRowTexts, startWithEngines } from '../testing/tree-testing';
import type { SiteEngine } from './engines';
import { configureEngines } from './settings';

const drawing = 'fake\nnamespace Drawing\n public class Circle\n  public method Area\n';
const csharpSettings: SettingsSection = {
    id: 'c#',
    title: 'C#',
    properties: {
        yieldReturn: { type: 'boolean', default: true, description: 'Decompile enumerators.' },
        asyncAwait: { type: 'boolean', default: false, description: 'Decompile async methods.' },
    },
};

const openWorkbench = startWorkbench();

function findFontSizeSetting(page: Page) {
    return page.getByRole('dialog', { name: 'Settings' }).locator('.setting-item').filter({ hasText: 'Editor: Font Size' }).first();
}

function findFontSizeInput(page: Page) {
    return findFontSizeSetting(page).locator('input').first();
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

// opens the Settings editor with only the engines' settings
async function openEngineSettings(page: Page) {
    await openSettings(page);
    await page.keyboard.insertText('@id:decompiler.*');
    await findFontSizeSetting(page).waitFor({ state: 'detached' });
}

// reads the entries of the Settings editor's tree, each with its settings' count, and the titles of the shown settings
async function readSettings(page: Page) {
    return {
        sections: await page.locator('.settings-toc-container .monaco-list-row').allTextContents(),
        titles: await page.locator('.settings-editor .setting-item-title').allTextContents(),
    };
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

test("Settings editor lists the engines' settings below Decompiler in the order of the engines and their manifests", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { fake: null, csharp: { extensions: ['.dll'], settings: csharpSettings } });
    await openEngineSettings(page);

    const expected = {
        sections: ['Extensions (3)', 'Decompiler (3)', 'Fake (1)', 'C# (2)'],
        titles: ['Decompiler › Fake: Shout', 'Decompiler › C#: Yield Return', 'Decompiler › C#: Async Await'],
    };
    expect(await readUntil(() => readSettings(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('Settings editor leaves the Extensions entry out when no engine has settings', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { csharp: { extensions: ['.dll'] } });
    await openSettings(page);
    await page.locator('.settings-toc-container .monaco-list-row').filter({ hasText: 'Application' }).waitFor();

    expect((await readSettings(page)).sections.filter(section => /Extensions|Decompiler/.test(section))).toEqual([]);
}, testTimeoutMs);

test('a changed setting applies to a file that opens after it', async () => {
    const { page } = await openWorkbench();
    await turnOnShout(page);
    await page.keyboard.press('Escape');
    await openCircle(page, drawing, 'Area');

    const expected = ['public class CIRCLE', '    public method AREA', ''];
    expect(await readUntil(() => readLines(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('a changed setting writes the open document again and keeps the expanded rows', async () => {
    const { page } = await openWorkbench();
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
    const { page } = await openWorkbench();
    await turnOnShout(page);
    await page.reload();
    await findOpenFilesButton(page).waitFor();
    await openCircle(page, drawing, 'Area');

    const expected = ['public class CIRCLE', '    public method AREA', ''];
    expect(await readUntil(() => readLines(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('a setting with # in its key, changed in settings.json, applies to a file that opens beside an open file', async () => {
    const { page } = await openWorkbench();
    const settings: SettingsSection = { ...fakeManifest.settings!, id: 'c#', title: 'C#' };
    await startWithEngines(page, { fake: { extensions: ['.fake'], settings } });
    await openCircle(page, drawing, 'Area');

    await runCommand(page, 'Preferences: Open User Settings (JSON)');
    const editor = page.getByRole('dialog');
    await editor.locator('.view-line').first().click();
    await page.keyboard.press('Control+A');
    // leaves out the closing brace because the editor adds it
    await page.keyboard.insertText('{ "decompiler.c#.shout": true');
    await page.keyboard.press('Control+S');
    await readUntil(() => readStoredUserFile(page, '/User/settings.json'), '{ "decompiler.c#.shout": true}');
    await page.keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });

    await dropFiles(page, { 'shapes.fake': 'fake\nnamespace Shapes\n public class Square\n  public method Rotate\n' });
    await expandRows(page, 'shapes.fake', 'Shapes', 'Square');
    await findRow(page, 'Rotate').click();

    const expected = ['public class SQUARE', '    public method ROTATE', ''];
    expect(await readUntil(() => readLines(page), expected)).toEqual(expected);
}, testTimeoutMs);

test('an engine gets its changed settings before its files refresh, with the default for a value of the wrong type', () => {
    const stored: Record<string, unknown> = { 'decompiler.fake.shout': 'yes', 'decompiler.c#.asyncAwait': true };
    const { configuration, reportChange } = createConfiguration(stored);
    const calls: [id: string, values: Record<string, unknown> | 'refresh'][] = [];
    const openFiles = { refreshFiles: ({ manifest }: SiteEngine) => void calls.push([manifest.id, 'refresh']) };
    const engines = [fakeManifest, { ...fakeManifest, id: 'csharp', settings: csharpSettings }].map(manifest => {
        const engine: Pick<Engine, 'configure'> = { configure: async values => void calls.push([manifest.id, values]) };

        return { manifest, engine: engine as Engine };
    });

    configureEngines(engines, configuration, openFiles);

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
        configureEngines([{ manifest: fakeManifest, engine: engine as Engine }], configuration, { refreshFiles: () => undefined });
        stored['decompiler.fake.shout'] = true;
        reportChange();
        await Bun.sleep(0);

        expect(calls).toEqual([{ shout: false }, { shout: true }]);
        expect(consoleError.mock.calls).toEqual([[failure], [failure]]);
    } finally {
        consoleError.mockRestore();
    }
});
