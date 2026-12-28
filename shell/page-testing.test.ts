import { sampleFiles } from '#contract/fake';
import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { openCircle, readActiveTab, readUntil } from './editor-testing';
import { runCommand, startWorkbench, testTimeoutMs } from './page-testing';

const openWorkbench = startWorkbench();

// moves the focus to the Symbols view once as soon as the palette shows the command, with the result in the returned
// state because a test would also pass when the focus stays in the palette
function takeFocusFromPalette(page: Page, title: string) {
    return page.evaluateHandle(title => {
        const state = { isSymbolsViewFocused: false };
        new MutationObserver((changes, observer) => {
            const labels = [...document.querySelectorAll('.quick-input-list .label-name')];
            const symbolsView = document.querySelector<HTMLElement>('.tree-explorer-viewlet-tree-view .monaco-list');
            if (symbolsView && labels.some(label => label.textContent === title)) {
                observer.disconnect();
                symbolsView.focus();
                state.isSymbolsViewFocused = document.activeElement === symbolsView;
            }
        }).observe(document.body, { childList: true, subtree: true });

        return state;
    }, title);
}

test('runCommand runs the command after the Symbols view takes the focus from the palette', async () => {
    const { page } = await openWorkbench();
    await openCircle(page, await sampleFiles.drawing.text(), 'Draw');
    const state = await takeFocusFromPalette(page, 'Help: About');

    await runCommand(page, 'Help: About');

    expect(await readUntil(() => readActiveTab(page), 'About')).toBe('About');
    expect(await state.jsonValue()).toEqual({ isSymbolsViewFocused: true });
}, testTimeoutMs);

test('runCommand runs the command once when the palette closes before the click', async () => {
    const { page } = await openWorkbench();
    await openCircle(page, await sampleFiles.drawing.text(), 'Draw');
    const state = await takeFocusFromPalette(page, 'View: Split Editor Right');

    await runCommand(page, 'View: Split Editor Right');
    // runs another command before the count because the About tab opens after the last split
    await runCommand(page, 'Help: About');

    expect(await readUntil(() => readActiveTab(page), 'About')).toBe('About');
    expect(await page.locator('.editor-group-container').count()).toBe(2);
    expect(await state.jsonValue()).toEqual({ isSymbolsViewFocused: true });
}, testTimeoutMs);
