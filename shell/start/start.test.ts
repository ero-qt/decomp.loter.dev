import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { type Browser, chromium, type Page } from 'playwright';
import { findOpenFilesButton, startSiteServer, testTimeoutMs } from '../testing/page-testing';

let server: ReturnType<typeof startSiteServer> | undefined;
let browser: Browser | undefined;
let page: Page | undefined;

beforeAll(async () => {
    server = startSiteServer();
    browser = await chromium.launch({ channel: 'chromium' });
});

afterEach(() => page?.close());

afterAll(async () => {
    await browser?.close();
    server?.stop();
});

// opens the site in a page whose requests for `stalledFiles` never get a response, and resolves once the page requests
// the file at `awaitedPath`
async function openWithStalledFiles(stalledFiles: string, awaitedPath: string) {
    page = await browser!.newPage();
    page.setDefaultTimeout(testTimeoutMs / 3);
    await page.route(stalledFiles, () => {});
    const awaited = page.waitForRequest(request => new URL(request.url()).pathname === awaitedPath);
    // doesn't wait for the page's load because a stalled file of the start keeps the page from it
    await page.goto(server!.url.href, { waitUntil: 'commit' });
    await awaited;
}

test("page fetches an engine's manifest while the extension's code still loads", async () => {
    await openWithStalledFiles('**/assets/extension-*.js', '/engines/native/manifest.json');
}, testTimeoutMs);

test("page fetches an engine's manifest while the workbench's code still loads", async () => {
    await openWithStalledFiles('**/assets/vendor-*.js', '/engines/native/manifest.json');
}, testTimeoutMs);

test("page fetches the engines' index and each engine's manifest once", async () => {
    const paths: string[] = [];
    page = await browser!.newPage();
    page.setDefaultTimeout(testTimeoutMs / 3);
    page.on('request', request => paths.push(new URL(request.url()).pathname));
    await page.goto(server!.url.href);
    await findOpenFilesButton(page).waitFor();
    await page.waitForLoadState('networkidle');

    const enginePaths = paths.filter(path => /^\/engines\/(index|[^/]+\/manifest)\.json$/.test(path));
    const engineIds: string[] = await (await fetch(new URL('engines/index.json', server!.url))).json();

    expect(enginePaths.sort()).toEqual(['/engines/index.json', ...engineIds.map(id => `/engines/${id}/manifest.json`)].sort());
}, testTimeoutMs);

test("page fetches the extension's code while the workbench's code still loads", async () => {
    const html = await (await fetch(server!.url)).text();
    const [, extensionPath] = /<link rel="modulepreload"[^>]* href="\.(\/assets\/extension-[\w-]+\.js)">/.exec(html) ?? [];

    await openWithStalledFiles('**/assets/vendor-*.js', extensionPath);
}, testTimeoutMs);

test('page with the dark theme fetches the dark theme once and leaves the light theme out', async () => {
    const themes: string[] = [];
    page = await browser!.newPage({ colorScheme: 'dark' });
    page.setDefaultTimeout(testTimeoutMs / 3);
    page.on('request', request => themes.push(.../\/assets\/(dark|light)-[\w-]+\.json$/.exec(new URL(request.url()).pathname)?.slice(1) ?? []));
    await page.goto(server!.url.href);
    await findOpenFilesButton(page).waitFor();
    await page.waitForLoadState('networkidle');

    expect(themes).toEqual(['dark']);
}, testTimeoutMs);
