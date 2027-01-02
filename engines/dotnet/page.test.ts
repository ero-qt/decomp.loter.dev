import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { closeDialog, findTab, readLines, readUntil, readWordColor, waitForTabs, writeSettings } from '../../shell/testing/editor-testing';
import { listOtherHostRequests, readStoredUserFile, startWorkbench, testTimeoutMs } from '../../shell/testing/page-testing';
import { dropFiles, expandRows, findRow, readRowIcon, readRowTexts } from '../../shell/testing/tree-testing';
import { compileAssembly, readFixture } from './testing';

const openWorkbench = startWorkbench();
const drawing = await (await readFixture('Drawing.dll')).bytes();
// the start of the class codicon's path, which the icon of a class's row draws
const classIconPath = 'M13.2069 10.4999';
const painterLine = 'public class Painter';
// the fixture's string as the editor writes it, with a no-break space
const fixtureString = '"héllo\u00a0✓"';
const dotnetFiles = /\/engines\/dotnet\/(?!manifest\.json)/;

// picks the item with the keyboard once the menu shows the item as focused because the menu can miss an early click
async function pickMenuItem(page: Page, label: string) {
    await page.getByRole('menuitem', { name: label }).hover();
    await page.locator('.context-view .action-item.focused').filter({ hasText: label }).waitFor();
    await page.keyboard.press('Enter');
}

// drops `Drawing.dll` and opens `Painter.cs` from the class's row
async function openPainter(page: Page) {
    await dropFiles(page, { 'Drawing.dll': drawing });
    await expandRows(page, 'Drawing.dll', 'Drawing');
    await findRow(page, 'Painter').click();
    await waitForTabs(page, 'About', 'Painter.cs');
}

test("dropped assembly lists its namespace and types, and a click on a type opens its C# with the theme's colors", async () => {
    const { page, violations, requests } = await openWorkbench();

    await openPainter(page);

    expect(await readRowIcon(page, 'Painter')).toContain(classIconPath);
    expect(await readUntil(async () => (await readLines(page)).includes(painterLine), true)).toBe(true);
    expect(await readUntil(() => readWordColor(page, painterLine, 'Painter'), '#56c9a2')).toBe('#56c9a2');
    expect(await readUntil(() => readWordColor(page, painterLine, 'public'), '#609fd2')).toBe('#609fd2');

    // reveals `Paint`, whose string and the number of the method below it are further down than the editor shows
    await expandRows(page, 'Painter');
    await findRow(page, 'Paint(Shape)').click();
    expect(await readUntil(() => readWordColor(page, 'héllo', fixtureString), '#c7988b')).toBe('#c7988b');
    expect(await readUntil(() => readWordColor(page, '% 2 !=', '2'), '#deb684')).toBe('#deb684');
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs * 2);

test('C# opens with 4 spaces for each level, which the status bar shows', async () => {
    const { page } = await openWorkbench();

    await openPainter(page);

    // selects the line's indentation because the editor draws a tab like spaces
    const brush = page.locator('.view-line').filter({ hasText: 'public class Brush' });
    await brush.click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+Home');
    const readStatus = async () => (await page.locator('.statusbar-item').allTextContents()).filter(item => /selected|^Spaces|^Tab Size/.test(item));
    const expected = ['Spaces: 4', expect.stringMatching(/, Col 1 \(4 selected\)$/)];
    await readUntil(async () => (await readStatus()).length, 2);
    expect(await readStatus()).toEqual(expected);
}, testTimeoutMs * 2);

test('a changed member order in the settings writes the open C# document again with the methods first', async () => {
    const { page } = await openWorkbench();
    await openPainter(page);
    // reads the line below the class's `{`
    const readFirstMember = async () => {
        const lines = await readLines(page);

        return lines[lines.indexOf(painterLine) + 2]?.trim();
    };
    expect(await readUntil(readFirstMember, 'public class Brush')).toBe('public class Brush');

    await writeSettings(page, '"decompiler.memberOrder": ["methods"]');
    await closeDialog(page);

    expect(await readUntil(readFirstMember, 'public void Paint(Shape shape)')).toBe('public void Paint(Shape shape)');
}, testTimeoutMs * 2);

test("async methods turned off in the settings write the open C# document again and list the compiler's type in the Symbols view", async () => {
    const { page } = await openWorkbench();
    await openPainter(page);
    await expandRows(page, 'Painter');
    const readStateMachines = async () => ({
        rows: (await readRowTexts(page)).filter(text => text.includes('<WaitAsync>')),
        lines: (await readLines(page)).filter(line => line.includes('struct <WaitAsync>')).map(line => line.trim()),
    });
    expect(await readStateMachines()).toEqual({ rows: [], lines: [] });

    await writeSettings(page, '"decompiler.c#.asyncAwait": false');
    await closeDialog(page);

    const expected = { rows: ['<WaitAsync>d__12'], lines: ['private struct <WaitAsync>d__12 : IAsyncStateMachine'] };
    expect(await readUntil(readStateMachines, expected)).toEqual(expected);
}, testTimeoutMs * 2);

test('C# 6 picked from the dropdown of the C# version writes the open C# document again in C# 6', async () => {
    const { page } = await openWorkbench();
    // makes room for the whole setting because the Settings editor otherwise scrolls to it, which closes the dropdown
    await page.setViewportSize({ width: 1280, height: 1200 });
    await openPainter(page);
    await expandRows(page, 'Painter');
    await findRow(page, 'Sum(int[])').click();
    const readCalls = async () => (await readLines(page)).map(line => line.trim()).filter(line => line.startsWith('num = '));
    expect(await readUntil(readCalls, ['num = Add(num, value);'])).toEqual(['num = Add(num, value);']);

    await page.keyboard.press('Control+,');
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.waitFor();
    await page.keyboard.insertText('@id:decompiler.c#.languageVersion');
    await dialog.getByRole('combobox', { name: 'decompiler.c#.languageVersion' }).click();
    await page.locator('.select-box-dropdown-list-container .option-text').getByText('C# 6', { exact: true }).click();
    // only closes the editor after the workbench stored the value because the editor writes it after a short delay
    const storedText = '"decompiler.c#.languageVersion": "C# 6"';
    await readUntil(async () => (await readStoredUserFile(page, '/User/settings.json'))?.includes(storedText) ?? false, true);
    await closeDialog(page);

    const calls = ['num = <Sum>g__Add|10_0(num, value);'];
    expect(await readUntil(readCalls, calls)).toEqual(calls);
}, testTimeoutMs * 2);

test("C# 6 picked in the settings lists a local function's method in the Symbols view", async () => {
    const { page } = await openWorkbench();
    await openPainter(page);
    await expandRows(page, 'Painter');
    const readLocalFunctions = async () => (await readRowTexts(page)).filter(text => text.includes('g__Add'));
    expect(await readLocalFunctions()).toEqual([]);

    await writeSettings(page, '"decompiler.c#.languageVersion": "C# 6"');
    await closeDialog(page);

    expect(await readUntil(readLocalFunctions, ['<Sum>g__Add|10_0(int, int)'])).toEqual(['<Sum>g__Add|10_0(int, int)']);
}, testTimeoutMs * 2);

test('a tab of a type that only an older C# version declares shows that the type is hidden once the version is Latest again', async () => {
    const { page } = await openWorkbench();
    const assembly = await compileAssembly('Anonymous', 'public class Plain { public object Make() => new { Size = 1 }; }');
    await writeSettings(page, '"decompiler.c#.languageVersion": "C# 2"');
    await closeDialog(page);
    await dropFiles(page, { 'Anonymous.dll': await assembly.bytes() });
    await expandRows(page, 'Anonymous.dll');

    const name = '<>f__AnonymousType0<<Size>j__TPar>';
    await findRow(page, name).click();
    await waitForTabs(page, 'About', `${name}.cs`);
    const typeLine = `internal sealed class ${name}`;
    expect(await readUntil(async () => (await readLines(page)).includes(typeLine), true)).toBe(true);

    await writeSettings(page, '"decompiler.c#.languageVersion": "Latest"');
    await closeDialog(page);

    const lines = [`${name} is hidden in the view csharp.`];
    expect(await readUntil(() => readLines(page), lines)).toEqual(lines);
    expect((await readRowTexts(page)).filter(text => text === name)).toEqual([]);
}, testTimeoutMs * 2);

test('C# documents follow a setting changed before the first drop and the last of 2 quick changes', async () => {
    const { page } = await openWorkbench();
    await writeSettings(page, '"decompiler.c#.asyncAwait": false');
    await closeDialog(page);

    await openPainter(page);
    await expandRows(page, 'Painter');
    const readStateMachines = async () => ({
        rows: (await readRowTexts(page)).filter(text => text.includes('<WaitAsync>')).length,
        lines: (await readLines(page)).filter(line => line.includes('struct <WaitAsync>')).length,
    });
    expect(await readUntil(readStateMachines, { rows: 1, lines: 1 })).toEqual({ rows: 1, lines: 1 });

    await writeSettings(page, '"decompiler.c#.asyncAwait": false, "decompiler.c#.yieldReturn": false');
    await closeDialog(page);
    await writeSettings(page, '"decompiler.c#.asyncAwait": true');
    await closeDialog(page);

    expect(await readUntil(readStateMachines, { rows: 0, lines: 0 })).toEqual({ rows: 0, lines: 0 });
    expect((await readRowTexts(page)).filter(text => text.includes('<Steps>'))).toEqual([]);
}, testTimeoutMs * 3);

test('workbench loads the .NET worker, the runtime and the C# grammar only after a drop', async () => {
    const { page, requests } = await openWorkbench();
    const startRequests = [...requests];

    await dropFiles(page, { 'Drawing.dll': drawing });
    await expandRows(page, 'Drawing.dll', 'Drawing');
    await readUntil(async () => requests.some(url => /csharp\.tmLanguage/.test(url)), true);
    const listedRequests = [...requests];
    const grammar = requests.filter(url => /csharp\.tmLanguage/.test(url));

    expect(startRequests.filter(url => dotnetFiles.test(url))).toEqual([]);
    expect(listedRequests.some(url => url.endsWith('/engines/dotnet/worker.js'))).toBe(true);
    expect(listedRequests.some(url => url.endsWith('/engines/dotnet/_framework/dotnet.js'))).toBe(true);
    expect(listedRequests.some(url => /\/engines\/dotnet\/_framework\/.+\.wasm$/.test(url))).toBe(true);
    expect(grammar.length).toBeGreaterThanOrEqual(1);
    expect(startRequests.filter(url => grammar.includes(url))).toEqual([]);
}, testTimeoutMs * 2);

test("Show IL to the Side in Painter's menu opens Painter.il beside Painter.cs with the theme's opcode color", async () => {
    const { page, violations, requests } = await openWorkbench();
    await openPainter(page);
    await expandRows(page, 'Painter');

    await findRow(page, 'Painter').click({ button: 'right' });
    await pickMenuItem(page, 'Show IL to the Side');
    const ilTab = page.locator('.tab .label-name').getByText('Painter.il', { exact: true });
    await ilTab.waitFor();
    await page.locator('.editor-group-container').filter({ has: ilTab }).locator('.view-line').first().click();
    const rowTexts = await readRowTexts(page);

    expect(await readUntil(() => readWordColor(page, 'IL_0001: ldfld', 'ldfld'), '#609fd2')).toBe('#609fd2');
    expect(rowTexts).toContain('Count');
    expect(rowTexts.filter(text => /get_Count|k__BackingField|<Steps>d__11/.test(text))).toEqual([]);
    expect(requests.filter(url => /il\.tmLanguage/.test(url)).length).toBeGreaterThanOrEqual(1);
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs * 2);

test('Tab Size in the settings changes the open IL', async () => {
    const { page } = await openWorkbench();
    await openPainter(page);
    await expandRows(page, 'Painter');
    await findRow(page, 'Painter').click({ button: 'right' });
    await pickMenuItem(page, 'Show IL to the Side');
    await waitForTabs(page, 'About', 'Painter.cs', 'Painter.il');
    await findTab(page, 'Painter.il').click();
    const readNestedClass = async () => (await readLines(page)).slice(4, 6);
    const write = (indent: string) => [
        `${indent}.class nested public auto ansi beforefieldinit Brush`,
        `${indent}${indent}extends [System.Runtime]System.Object`,
    ];
    expect(await readUntil(readNestedClass, write('    '))).toEqual(write('    '));

    await writeSettings(page, '"editor.tabSize": 2');
    await closeDialog(page);

    expect(await readUntil(readNestedClass, write('  '))).toEqual(write('  '));
}, testTimeoutMs * 2);
