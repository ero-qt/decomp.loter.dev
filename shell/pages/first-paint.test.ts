import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type Browser, chromium, type Page, type ViewportSize } from 'playwright';
import { startSiteServer, testTimeoutMs } from '../testing/page-testing';

let server: ReturnType<typeof startSiteServer> | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
    server = startSiteServer();
    // shows the scrollbars, which Playwright hides by default, because a scrollbar takes room in Chrome on Windows and
    // Linux
    browser = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--hide-scrollbars'] });
});

afterAll(async () => {
    await browser?.close();
    server?.stop();
});

// records whether the About tab shows its heading at the moment `.first-paint` leaves the page
function watchTakeover() {
    const state = window as unknown as { isAboutTabShownAtTakeover?: boolean };
    let firstPaint: Element | null = null;
    new MutationObserver((_, observer) => {
        firstPaint ??= document.querySelector('.first-paint');
        if (firstPaint && !firstPaint.isConnected) {
            const heading = document.querySelector('#workbench .about-page h1');
            state.isAboutTabShownAtTakeover = (heading?.getBoundingClientRect().height ?? 0) > 0;
            observer.disconnect();
        }
    }).observe(document, { childList: true, subtree: true });
}

// opens the page in a window of `viewport`'s size, with the page's scripts blocked when `isScriptBlocked` is true
async function openPage(colorScheme: 'dark' | 'light', viewport: ViewportSize, isScriptBlocked: boolean): Promise<Page> {
    // gives the page a screen taller than the window because the workbench takes a window with the screen's height as
    // full screen
    const page = await browser!.newPage({ colorScheme, viewport, screen: { width: 1920, height: 1080 } });
    page.setDefaultTimeout(testTimeoutMs / 3);
    if (isScriptBlocked) {
        await page.route('**/*.js', route => route.abort());
    }
    await page.addInitScript(watchTakeover);
    await page.goto(server!.url.href);

    return page;
}

// reads the box, the colors and the generic font family of each part of the About page inside `scope` that the layout
// or the theme places or colors, with the generic family because the boxes can't show a wrong font on a machine with
// only one font
async function readAboutPage(page: Page, scope: string) {
    return page.locator(`${scope} .about-page`).evaluate(article => {
        return ['h1', '.usage p', 'td', 'code', 'kbd', 'a', '.links'].map(selector => {
            const part = article.querySelector(selector)!;
            const box = part.getBoundingClientRect();
            const style = getComputedStyle(part);

            const colors = [style.color, style.backgroundColor, style.borderBottomColor];
            const genericFamily = style.fontFamily.split(',').at(-1)!.trim();

            return [selector, [box.x, box.y, box.width, box.height].map(Math.round), ...colors, genericFamily];
        });
    });
}

// the side bar takes a quarter of the tablet's window, which is narrower than 1200 pixels, and stops shrinking at 170
// pixels in the phone's window, which is narrower than 680 pixels
test.each([
    ['dark', 'laptop', { width: 1280, height: 800 }],
    ['light', 'laptop', { width: 1280, height: 800 }],
    ['dark', 'tablet', { width: 1024, height: 768 }],
    ['dark', 'phone', { width: 390, height: 844 }],
] as const)(
    "page shows the About page before its scripts load, in the %s theme's colors at the About tab's place in a %s's window",
    async (colorScheme, _, viewport) => {
        const blocked = await openPage(colorScheme, viewport, true);
        await blocked.locator('.first-paint .about-page h1').waitFor();
        const firstPaint = await readAboutPage(blocked, '.first-paint');
        await blocked.close();

        const page = await openPage(colorScheme, viewport, false);
        await page.locator('.first-paint').waitFor({ state: 'detached' });
        const aboutTab = await readAboutPage(page, '#workbench');
        await page.close();

        expect(firstPaint).toEqual(aboutTab);
    },
    testTimeoutMs,
);

test('page keeps the About page from before its scripts load until the About tab shows', async () => {
    const page = await openPage('dark', { width: 1280, height: 800 }, false);
    await page.locator('.first-paint').waitFor({ state: 'detached' });
    const isAboutTabShown = await page.evaluate(() => (window as unknown as { isAboutTabShownAtTakeover?: boolean }).isAboutTabShownAtTakeover);
    await page.close();

    expect(isAboutTabShown).toBe(true);
}, testTimeoutMs);
