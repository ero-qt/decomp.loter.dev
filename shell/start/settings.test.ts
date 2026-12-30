import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { readLines, readUntil } from '../testing/editor-testing';
import { findOpenFilesButton, readStoredUserFile, runCommand, startWorkbench, testTimeoutMs } from '../testing/page-testing';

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
