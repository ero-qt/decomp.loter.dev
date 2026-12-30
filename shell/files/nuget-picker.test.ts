import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { zipFile } from '../../engines/shared/zip-testing';
import { readResults, readUntil, readWarnings } from '../testing/editor-testing';
import { listOtherHostRequests, runCommand, startWorkbench, testTimeoutMs } from '../testing/page-testing';
import { expandRows, findProgressStrip, readRowTexts, startWithEngines } from '../testing/tree-testing';

const openWorkbench = startWorkbench();
// the fake engine with the extension of the assemblies in a package
const engines = { fake: { extensions: ['.fake', '.dll'] } };
const assembly = { name: 'lib/net8.0/Example.dll', bytes: new TextEncoder().encode('fake\nnamespace Net8\n') };
const examplePath = '/v3-flatcontainer/example/2.0.0/example.2.0.0.nupkg';
const example = writeSearchAnswer('Example', '1.0.0', '2.0.0', '3.0.0-beta.1');

// writes the JSON that nuget.org sends for a search that finds 1 package with the versions, oldest first
function writeSearchAnswer(id: string, ...versions: string[]): object {
    const found = {
        id,
        version: versions.at(-1),
        description: `The package ${id}.`,
        totalDownloads: 1,
        verified: false,
        versions: versions.map(version => ({ version, downloads: 1 })),
    };

    return { totalHits: 1, data: [found] };
}

/**
 * Serves nuget.org's hosts to the page. A search gets the value that `search` returns for its text, or an error for
 * `undefined`. A download gets the bytes at its path in `packages`, or a missing file.
 */
async function serveNuGet(
    page: Page,
    search: (text: string) => object | undefined | Promise<object>,
    packages: Record<string, Uint8Array> = {},
) {
    const headers = { 'access-control-allow-origin': '*' };

    await page.route(({ hostname }) => hostname.endsWith('.nuget.org'), async route => {
        const { hostname, pathname, searchParams } = new URL(route.request().url());
        if (hostname === 'api.nuget.org') {
            const bytes = packages[pathname];
            await route.fulfill(bytes ? { headers, body: Buffer.from(bytes) } : { headers, status: 404 });

            return;
        }

        const answer = await search(searchParams.get('q') ?? '');
        await route.fulfill(answer ? { headers, json: answer } : { headers, status: 503 });
    });
}

function findPickerInput(page: Page) {
    return page.locator('.quick-input-box input');
}

async function openPicker(page: Page) {
    await page.getByRole('button', { name: 'Open NuGet Package', exact: true }).click();
    await findPickerInput(page).waitFor();
}

function listOtherHosts(page: Page, requests: string[]): string[] {
    return listOtherHostRequests(page, requests).map(url => new URL(url).host);
}

/** Waits until the picker shows the labels and reads the picker's labels. */
function readLabels(page: Page, ...expected: string[]): Promise<string[]> {
    // leaves out hidden labels because the workbench keeps the detail of an earlier picker's row hidden in a reused row
    const labels = page.locator('.quick-input-list .monaco-list-row .label-name').filter({ visible: true });

    return readUntil(() => labels.allTextContents(), expected);
}

// searches for the package `Example` and picks it, which opens the version pick with the version 2.0.0 first
async function pickExample(page: Page) {
    await openPicker(page);
    await findPickerInput(page).fill('example');
    expect(await readUntil(() => readResults(page), ['Example 2.0.0'])).toEqual(['Example 2.0.0']);
    await page.keyboard.press('Enter');

    const versions = ['2.0.0', '3.0.0-beta.1', '1.0.0'];
    expect(await readLabels(page, ...versions)).toEqual(versions);
}

test("picking a package that a search finds and one of its versions opens the package's assembly", async () => {
    const { page, violations, requests } = await openWorkbench();
    await serveNuGet(page, () => example, { [examplePath]: zipFile([assembly]) });
    await startWithEngines(page, engines);

    await pickExample(page);
    await page.keyboard.press('Enter');

    await expandRows(page, 'Example.dll');
    expect(await readRowTexts(page)).toEqual(['Example.dll', 'Net8']);
    expect(await readWarnings(page)).toEqual([]);
    expect(violations).toEqual([]);
    expect(listOtherHosts(page, requests)).toEqual(['azuresearch-usnc.nuget.org', 'api.nuget.org']);
}, testTimeoutMs);

test("the page's start, the opened picker and a blank text don't ask another host before a typed search does", async () => {
    const { page, requests } = await openWorkbench();
    await serveNuGet(page, () => example);

    await runCommand(page, 'File: Open NuGet Package...');
    // waits for the empty box because the command palette's box shows the command until the picker opens
    expect(await readUntil(() => findPickerInput(page).inputValue(), '')).toBe('');
    await findPickerInput(page).fill('  ');
    // gives a search the time to start, because the picker waits for a break in the typing first
    await Bun.sleep(1000);
    expect(listOtherHosts(page, requests)).toEqual([]);

    await findPickerInput(page).fill('example');
    const searched = ['azuresearch-usnc.nuget.org'];
    expect(await readUntil(async () => listOtherHosts(page, requests), searched)).toEqual(searched);
}, testTimeoutMs);

test("a slower answer for an older text doesn't replace the newer text's results", async () => {
    const { page } = await openWorkbench();
    const slowAnswer = Promise.withResolvers<object>();
    const texts: string[] = [];
    await serveNuGet(page, text => {
        texts.push(text);

        return text === 'older' ? slowAnswer.promise : writeSearchAnswer('Newer', '1.0.0');
    });

    await openPicker(page);
    await findPickerInput(page).fill('older');
    expect(await readUntil(async () => texts, ['older'])).toEqual(['older']);
    await findPickerInput(page).fill('newer');
    expect(await readUntil(() => readResults(page), ['Newer 1.0.0'])).toEqual(['Newer 1.0.0']);

    slowAnswer.resolve(writeSearchAnswer('Older', '1.0.0'));
    // gives the older answer the time to show up
    await Bun.sleep(1000);
    expect(await readResults(page)).toEqual(['Newer 1.0.0']);
}, testTimeoutMs);

test("a search shows a warning when both of nuget.org's search hosts fail", async () => {
    const { page } = await openWorkbench();
    await serveNuGet(page, () => undefined);

    await openPicker(page);
    await findPickerInput(page).fill('example');

    const warning = "nuget.org doesn't answer.";
    expect(await readWarnings(page, warning)).toEqual([warning]);
}, testTimeoutMs);

test("a download that fails shows a warning and doesn't add a row", async () => {
    const { page } = await openWorkbench();
    await serveNuGet(page, () => example);

    await pickExample(page);
    await page.keyboard.press('Enter');

    const warning = "Example 2.0.0 can't be downloaded from nuget.org.";
    expect(await readWarnings(page, warning)).toEqual([warning]);
    await findProgressStrip(page).waitFor({ state: 'hidden' });
    expect(await readRowTexts(page)).toEqual([]);
}, testTimeoutMs);

test("the picker shows nuget.org's order, the newest stable version and the first line of the description as plain text", async () => {
    const { page } = await openWorkbench();
    const found = [
        // `+build-5` is build metadata, so 1.1.0 is a stable version
        { id: 'Zebra', description: '$(flame) Fast.\r\nReads files.', versions: ['1.0.0', '1.1.0+build-5', '2.0.0-rc.1'] },
        { id: 'Middle', description: null, versions: ['1.0.0-alpha', '1.0.0-beta'] },
        { id: 'Example', description: '\n  Small.\nReads files.', versions: ['1.0.0'] },
    ];
    const data = found.map(({ versions, ...rest }) => ({ ...rest, version: versions.at(-1), versions: versions.map(version => ({ version })) }));
    await serveNuGet(page, () => ({ data }));

    await openPicker(page);
    await findPickerInput(page).fill('example');

    const results = ['Zebra 1.1.0+build-5', 'Middle 1.0.0-beta', 'Example 1.0.0'];
    expect(await readUntil(() => readResults(page), results)).toEqual(results);
    const details = page.locator('.quick-input-list .quick-input-list-label-meta .label-name').filter({ visible: true });
    expect(await details.allTextContents()).toEqual(['$(flame) Fast.', 'Small.']);
}, testTimeoutMs);

test('typing without a break sends 1 search', async () => {
    const { page } = await openWorkbench();
    const texts: string[] = [];
    await serveNuGet(page, text => {
        texts.push(text);

        return example;
    });

    await openPicker(page);
    await findPickerInput(page).pressSequentially('example');
    expect(await readUntil(() => readResults(page), ['Example 2.0.0'])).toEqual(['Example 2.0.0']);
    expect(texts).toEqual(['example']);
}, testTimeoutMs);

test('a cleared text removes the results', async () => {
    const { page } = await openWorkbench();
    await serveNuGet(page, () => example);

    await openPicker(page);
    await findPickerInput(page).fill('example');
    expect(await readUntil(() => readResults(page), ['Example 2.0.0'])).toEqual(['Example 2.0.0']);

    await findPickerInput(page).fill('');
    expect(await readUntil(() => readResults(page), [])).toEqual([]);
}, testTimeoutMs);

test("Escape during a search doesn't show a warning for the canceled search", async () => {
    const { page, requests } = await openWorkbench();
    const slowAnswer = Promise.withResolvers<object>();
    await serveNuGet(page, () => slowAnswer.promise);

    await openPicker(page);
    await findPickerInput(page).fill('example');
    const searched = ['azuresearch-usnc.nuget.org'];
    expect(await readUntil(async () => listOtherHosts(page, requests), searched)).toEqual(searched);
    await page.keyboard.press('Escape');
    await findPickerInput(page).waitFor({ state: 'hidden' });

    slowAnswer.resolve({});
    // gives a warning or a request to the second host the time to show up
    await Bun.sleep(1000);
    expect(await readWarnings(page)).toEqual([]);
    expect(listOtherHosts(page, requests)).toEqual(searched);
}, testTimeoutMs);

test("Escape in the version pick doesn't download the package", async () => {
    const { page, requests } = await openWorkbench();
    await serveNuGet(page, () => example);

    await pickExample(page);
    await page.keyboard.press('Escape');
    await findPickerInput(page).waitFor({ state: 'hidden' });

    // gives a download or a warning the time to show up
    await Bun.sleep(1000);
    expect(listOtherHosts(page, requests)).toEqual(['azuresearch-usnc.nuget.org']);
    expect(await readWarnings(page)).toEqual([]);
    expect(await readRowTexts(page)).toEqual([]);
}, testTimeoutMs);

test('a download runs the progress strip and then asks for the target framework of the package', async () => {
    const { page } = await openWorkbench();
    await serveNuGet(page, () => example);
    const download = Promise.withResolvers<Buffer>();
    await page.route(`https://api.nuget.org${examplePath}`, async route => {
        await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: await download.promise });
    });
    await startWithEngines(page, engines);

    await pickExample(page);
    await page.keyboard.press('Enter');
    await findProgressStrip(page).waitFor();

    const olderAssembly = { name: 'lib/net6.0/Example.dll', bytes: new TextEncoder().encode('fake\nnamespace Net6\n') };
    download.resolve(Buffer.from(zipFile([assembly, olderAssembly])));
    expect(await readLabels(page, 'net8.0', 'net6.0')).toEqual(['net8.0', 'net6.0']);
}, testTimeoutMs);
