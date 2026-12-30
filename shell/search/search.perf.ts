import { expect, test } from 'bun:test';
import { readUntil } from '../testing/editor-testing';
import { startWorkbench, testTimeoutMs } from '../testing/page-testing';
import { dropAndWait } from '../testing/tree-testing';
import { scoreMatches, sortMatches } from './matches';

const openWorkbench = startWorkbench();

function writeClasses(count: number): string {
    return `fake\n${Array.from({ length: count }, (_, index) => `public class Class${index}\n`).join('')}`;
}

test('scoreMatches and sortMatches score and sort 100,000 texts', () => {
    const items = Array.from({ length: 100_000 }, (_, index) => ({ text: `Class${index}` }));
    const start = performance.now();

    expect(sortMatches(scoreMatches(items, 'class'))).toHaveLength(100_000);
    console.log(`scoring and sorting took ${Math.round(performance.now() - start)} ms`);
});

test('Ctrl+T finds a class in each of 2 files with 100,000 classes', async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'first.fake': writeClasses(100_000), 'second.fake': writeClasses(100_000) });
    const start = performance.now();

    await page.keyboard.press('Control+T');
    await page.keyboard.insertText('Class99999');

    const expected = ['Class99999 first.fake', 'Class99999 second.fake'];
    const read = () => page.locator('.quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => {
        return `${row.querySelector('.label-name')?.textContent} ${row.querySelector('.label-description')?.textContent}`;
    }).sort());
    expect(await readUntil(read, expected)).toEqual(expected);
    const heapBytes = await page.evaluate(() => (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize);
    console.log(`the search took ${Math.round(performance.now() - start)} ms with a heap of ${Math.round(heapBytes / 1e6)} MB`);
}, 2 * testTimeoutMs);
