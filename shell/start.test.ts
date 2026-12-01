import { afterAll, afterEach, beforeAll, test } from 'bun:test';
import { type Browser, chromium, type Page } from 'playwright';
import { startSiteServer, testTimeoutMs } from './page-testing';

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

test("page fetches the extension's code while the workbench's code still loads", async () => {
    const html = await (await fetch(server!.url)).text();
    const [, extensionPath] = /<link rel="modulepreload"[^>]* href="\.(\/assets\/extension-[\w-]+\.js)">/.exec(html) ?? [];

    await openWithStalledFiles('**/assets/vendor-*.js', extensionPath);
}, testTimeoutMs);
