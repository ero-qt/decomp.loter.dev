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
    await page.goto(server!.url.href);
    await awaited;
}

test("page fetches an engine's manifest while the extension's code still loads", async () => {
    await openWithStalledFiles('**/assets/extension-*.js', '/engines/native/manifest.json');
}, testTimeoutMs);
