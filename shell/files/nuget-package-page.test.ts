import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { zipFile } from '../../engines/shared/zip-testing';
import { readUntil, readWarnings } from '../testing/editor-testing';
import { findOpenFilesButton, listOtherHostRequests, startWorkbench, testTimeoutMs } from '../testing/page-testing';
import { dropFiles, expandRows, findProgressStrip, findRow, readRowTexts, startWithEngines } from '../testing/tree-testing';

const openWorkbench = startWorkbench();
// the fake engine with the extension of the assemblies in a package
const engines = { fake: { extensions: ['.fake', '.dll'] } };
const drawing = 'fake\nnamespace Drawing\n';
const twoFrameworks = packFiles({
    'lib/net6.0/Example.dll': 'fake\nnamespace Net6\n',
    'lib/net8.0/Example.dll': 'fake\nnamespace Net8\n',
});

function packFiles(files: Record<string, string>): Uint8Array {
    return zipFile(Object.entries(files).map(([name, text]) => ({ name, bytes: new TextEncoder().encode(text) })));
}

/** Waits until the quick pick shows the target frameworks and reads them. */
function readFrameworks(page: Page, ...expected: string[]): Promise<string[]> {
    return readUntil(() => page.locator('.quick-input-list .monaco-list-row .label-name').allTextContents(), expected);
}

test('a dropped package with 2 target frameworks opens the assembly of the picked one without a request to another host', async () => {
    const { page, requests } = await openWorkbench();
    await startWithEngines(page, engines);

    await dropFiles(page, { 'example.1.0.0.nupkg': twoFrameworks });

    expect(await readFrameworks(page, 'net8.0', 'net6.0')).toEqual(['net8.0', 'net6.0']);
    const placeholder = await page.locator('.quick-input-box input').getAttribute('placeholder');
    expect(placeholder).toBe('Select the target framework of example.1.0.0.nupkg');

    await page.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'net6.0' }).click();
    await expandRows(page, 'Example.dll');
    expect(await readRowTexts(page)).toEqual(['Example.dll', 'Net6']);
    expect(await readWarnings(page)).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs);

test('Escape in the quick pick skips the package without a warning and opens the other dropped file', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, engines);

    await dropFiles(page, { 'example.1.0.0.nupkg': twoFrameworks, 'drawing.fake': drawing });
    expect(await readFrameworks(page, 'net8.0', 'net6.0')).toEqual(['net8.0', 'net6.0']);
    await page.keyboard.press('Escape');

    await findRow(page, 'drawing.fake').waitFor();
    await findProgressStrip(page).waitFor({ state: 'hidden' });
    expect(await readRowTexts(page)).toEqual(['drawing.fake']);
    expect(await readWarnings(page)).toEqual([]);
}, testTimeoutMs);

test('a dropped package without assemblies shows a warning and the other dropped file opens', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, engines);

    await dropFiles(page, { 'content.1.0.0.nupkg': packFiles({ 'content/readme.txt': 'A text file.' }), 'drawing.fake': drawing });

    await findRow(page, 'drawing.fake').waitFor();
    const warning = "No file in 'content.1.0.0.nupkg' can be opened.";
    expect(await readWarnings(page, warning)).toEqual([warning]);
}, testTimeoutMs);

test("a dropped package that isn't a zip file shows a warning and the other dropped file opens", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, engines);

    await dropFiles(page, { 'damaged.1.0.0.nupkg': 'not a package', 'drawing.fake': drawing });

    await findRow(page, 'drawing.fake').waitFor();
    const warning = "No file in 'damaged.1.0.0.nupkg' can be opened.";
    expect(await readWarnings(page, warning)).toEqual([warning]);
}, testTimeoutMs);

test('a picked package with 1 target framework opens without a quick pick', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, engines);
    const buffer = Buffer.from(packFiles({ 'lib/net8.0/Example.dll': 'fake\nnamespace Net8\n', 'lib/net6.0/_._': '' }));

    const chooser = page.waitForEvent('filechooser');
    await findOpenFilesButton(page).click();
    await (await chooser).setFiles({ name: 'example.1.0.0.nupkg', mimeType: 'application/octet-stream', buffer });

    await expandRows(page, 'Example.dll');
    expect(await readRowTexts(page)).toEqual(['Example.dll', 'Net8']);
    expect(await readWarnings(page)).toEqual([]);
}, testTimeoutMs);

test('2 dropped packages ask for their target frameworks one after another and both open', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, engines);
    const otherPackage = packFiles({
        'lib/net48/Other.dll': 'fake\nnamespace Net48\n',
        'lib/netstandard2.0/Other.dll': 'fake\nnamespace Standard\n',
    });

    await dropFiles(page, { 'example.1.0.0.nupkg': twoFrameworks, 'other.1.0.0.nupkg': otherPackage, 'drawing.fake': drawing });
    expect(await readFrameworks(page, 'net8.0', 'net6.0')).toEqual(['net8.0', 'net6.0']);
    await page.keyboard.press('Enter');
    expect(await readFrameworks(page, 'netstandard2.0', 'net48')).toEqual(['netstandard2.0', 'net48']);
    await page.keyboard.press('Enter');

    await findRow(page, 'Other.dll').waitFor();
    await findProgressStrip(page).waitFor({ state: 'hidden' });
    expect((await readRowTexts(page)).toSorted()).toEqual(['Example.dll', 'Other.dll', 'drawing.fake']);
    expect(await readWarnings(page)).toEqual([]);
}, testTimeoutMs);

test('a package dropped while another package asks for its target framework waits for the answer', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, engines);
    const otherPackage = packFiles({
        'lib/net48/Other.dll': 'fake\nnamespace Net48\n',
        'lib/netstandard2.0/Other.dll': 'fake\nnamespace Standard\n',
    });

    await dropFiles(page, { 'example.1.0.0.nupkg': twoFrameworks });
    expect(await readFrameworks(page, 'net8.0', 'net6.0')).toEqual(['net8.0', 'net6.0']);
    await dropFiles(page, { 'other.1.0.0.nupkg': otherPackage, 'drawing.fake': drawing });
    // waits for the second drop's file because its package would replace the first package's quick pick then
    await findRow(page, 'drawing.fake').waitFor();
    expect(await readFrameworks(page, 'net8.0', 'net6.0')).toEqual(['net8.0', 'net6.0']);
    await page.keyboard.press('Enter');
    expect(await readFrameworks(page, 'netstandard2.0', 'net48')).toEqual(['netstandard2.0', 'net48']);
    await page.keyboard.press('Enter');

    await findRow(page, 'Other.dll').waitFor();
    expect((await readRowTexts(page)).toSorted()).toEqual(['Example.dll', 'Other.dll', 'drawing.fake']);
    expect(await readWarnings(page)).toEqual([]);
}, testTimeoutMs);

test('a dropped folder opens its files without asking for the target framework of a package in it', async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, engines);

    await dropFiles(page, { 'bin/drawing.fake': drawing, 'bin/example.1.0.0.nupkg': twoFrameworks });

    await findRow(page, 'drawing.fake').waitFor();
    await findProgressStrip(page).waitFor({ state: 'hidden' });
    expect(await readRowTexts(page)).toEqual(['drawing.fake']);
    expect(await readWarnings(page)).toEqual([]);
}, testTimeoutMs);
