import { sampleFiles } from '#contract/fake';
import type { WorkerRequest } from '#contract/serve';
import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { aboutTab, findTab, findWord, openCircle, readActiveTab, readTabs, readUntil, readWarnings, waitForTabs } from '../testing/editor-testing';
import {
    collectErrors,
    findOpenFilesButton,
    listOtherHostRequests,
    startWorkbench,
    testTimeoutMs,
    waitForEngineCalls,
    waitForEngineReplies,
} from '../testing/page-testing';
import {
    dropAndWait,
    dropFiles,
    expandRows,
    findPaneHeader,
    findRow,
    findRows,
    readRowIcon,
    readRowTexts,
    readRowTooltip,
    readSelectedRows,
    serveTestEngine,
    startWithEngines,
    testEngine,
    writeFiles,
} from '../testing/tree-testing';

const openWorkbench = startWorkbench();
const drawing = await sampleFiles.drawing.text();
const shapes = await sampleFiles.shapes.text();
const crashText = 'The engine crashed while it opened the file.';
const notLoadedText = "The engine didn't load. The connection may be lost.";
const parts = `fake
namespace Alpha
section Resources
 private resource palette.txt 24 bytes
section References
 reference Shapes 1.0.0.0
public class Zeta
`;

const unsorted = `fake
public class Zeta
namespace Beta
 public class Shape
  public static method Largest
  private field sides
  public field Edges
  public field Corners
namespace Alpha
`;

const usesShapes = 'fake\nclass Painter\n method Paint\n  uses shapes.fake|Shapes.Shape.Area\n';

// a file whose row `Middle` only shows up in the file's 6th listing, between rows that are there from the start
const growing = `fake
${Array.from({ length: 40 }, (_, index) => `class Class${index}\n`).join('')}later 5 class Middle
class Nested
 method Inner
class Zeta
class Zoom
`;

function listEngineWorkers(page: Page): string[] {
    return page.workers().map(worker => new URL(worker.url()).pathname).filter(pathname => pathname.startsWith('/engines/'));
}

async function chooseFiles(page: Page, button: 'Open Files' | 'Open Folder', files: Record<string, string> | string) {
    const chooser = page.waitForEvent('filechooser');
    // hovers the Symbols view's header because the workbench only shows a view's title buttons on hover while the
    // Explorer has 2 views
    await findPaneHeader(page, 'Symbols').hover();
    await page.getByRole('button', { name: `${button}...` }).click();
    const buffers = Object.entries(files).map(([name, text]) => {
        return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) };
    });
    await (await chooser).setFiles(typeof files === 'string' ? files : buffers);
}

async function closeWithMenu(page: Page, label: string) {
    await findRow(page, label).click({ button: 'right' });
    // picks the item with the keyboard once the menu shows the item as focused because the menu can miss an early click
    await page.getByRole('menuitem', { name: 'Close' }).hover();
    await page.locator('.context-view .action-item.focused').waitFor();
    await page.keyboard.press('Enter');
    await findRow(page, label).waitFor({ state: 'detached' });
}

// waits for the worker's stop because an engine keeps the worker while the engine has an open file
async function closeLastFile(page: Page, label: string) {
    await findRow(page, label).click();
    const stopped = page.workers()[0].waitForEvent('close');
    await page.keyboard.press('Delete');
    await stopped;
}

// collects each different list of rows that the Symbols view shows in a frame of the page, because a wait would miss a
// row that is gone for a short time
async function watchRowTexts(page: Page): Promise<() => Promise<string[]>> {
    const shown = await page.evaluateHandle(() => {
        const texts = new Set<string>();
        function readFrame() {
            const rows = [...document.querySelectorAll<HTMLElement>('[role=tree][aria-label=Symbols] [role=treeitem]')];
            const sorted = rows.sort((first, second) => Number(first.dataset.index) - Number(second.dataset.index));
            texts.add(sorted.map(row => row.querySelector('.label-name')?.textContent).join(', '));
            requestAnimationFrame(readFrame);
        }
        readFrame();

        return texts;
    });

    return () => shown.evaluate(texts => [...texts]);
}

/**
 * Serves an engine that lists the class `Inner` in the namespace `Outer` and the class `Hidden` in the namespace
 * `Outer/1/class Inner` for every file.
 */
function serveOuterEngine() {
    onmessage = function ({ data }: MessageEvent<WorkerRequest>) {
        const listing = {
            values: new Int32Array([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 2, 0, 1, 0, 2, 3, 0]),
            names: ['Outer', 'Inner', 'Outer/1/class Inner', 'Hidden'],
            details: ['', '', '', ''],
            note: '',
            missingFiles: [],
        };
        // method -> the method's value
        const values: Record<string, unknown> = { claims: true, list: listing, listStrings: [] };
        if ('method' in data) {
            postMessage({ reply: { value: values[data.method] } });
        }
    };

    postMessage({ ready: true });
}

test("Symbols view lists a dropped fake file's namespace, class and members", async () => {
    const { page, violations, requests } = await openWorkbench();

    await dropFiles(page, { 'drawing.fake': drawing });
    await expandRows(page, 'drawing.fake', 'Drawing', 'Circle');

    expect((await readRowTexts(page)).slice(-6)).toEqual(['Drawing', 'Circle', 'Color', 'radius', 'Circle', 'Draw']);
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs);

test("symbol's row has a place by kind and name, a tooltip and an icon with the symbol's marks", async () => {
    const { page, violations } = await openWorkbench();

    await dropFiles(page, { 'unsorted.fake': unsorted });
    await expandRows(page, 'unsorted.fake', 'Beta', 'Shape');
    const icons = await Promise.all(['Corners', 'Edges', 'sides', 'Largest'].map(label => readRowIcon(page, label)));

    expect(await readRowTexts(page)).toEqual(['unsorted.fake', 'Alpha', 'Beta', 'Shape', 'Corners', 'Edges', 'sides', 'Largest', 'Zeta']);
    expect(await readRowTooltip(page, 'Largest')).toBe('public static Largest');
    expect(icons.map(icon => icon?.match(/<path /g)?.length)).toEqual([1, 1, 2, 2]);
    expect(icons[1]).toBe(icons[0]!);
    expect(icons[2]).toContain('<circle cx="12" cy="12" r="5"/>');
    expect(icons[3]).toContain('<circle cx="13" cy="3" r="3"/>');
    expect(violations).toEqual([]);
}, testTimeoutMs);

// reads the start of a codicon's path, which the icon of a row draws
async function readCodiconPath(codicon: string): Promise<string> {
    const svg = await Bun.file(`node_modules/@vscode/codicons/src/icons/${codicon}.svg`).text();

    return /<path [^>]*d="([^"]{16})/.exec(svg)![1];
}

test("sections come before namespaces with the icons of a folder, a library and a binary file with a private resource's badge", async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'parts.fake': parts });
    await expandRows(page, 'parts.fake', 'References', 'Resources');
    const icons = await Promise.all(['References', 'Shapes', 'palette.txt'].map(label => readRowIcon(page, label)));
    const paths = await Promise.all(['folder', 'library', 'file-binary'].map(readCodiconPath));

    expect(await readRowTexts(page)).toEqual([
        'parts.fake',
        'References',
        'Shapes 1.0.0.0',
        'Resources',
        'palette.txt 24 bytes',
        'Alpha',
        'Zeta',
    ]);
    expect(icons.map((icon, index) => icon?.includes(paths[index]))).toEqual([true, true, true]);
    expect(icons[2]).toContain('<circle cx="12" cy="12" r="5"/>');
}, testTimeoutMs);

test("clicks on a section's rows don't open a document", async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'parts.fake': parts });
    await expandRows(page, 'parts.fake', 'References', 'Resources');
    await findRow(page, 'Shapes').click();
    await findRow(page, 'palette.txt').dblclick();
    // opens Zeta last and waits for its document, because a document that the clicks before it opened would come first
    await findRow(page, 'Zeta').dblclick();
    await waitForEngineReplies(page, 'read');

    const tabs = [aboutTab, { label: 'Zeta.code', isPreview: false }];
    expect(await readUntil(() => readTabs(page), tabs)).toEqual(tabs);
}, testTimeoutMs);

test('Symbols view leaves out a row that the first view hides', async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'box.fake': 'fake\nclass Box\n hidden private field backing\n public method Get\n' });
    await expandRows(page, 'box.fake', 'Box');

    expect(await readRowTexts(page)).toEqual(['box.fake', 'Box', 'Get']);
}, testTimeoutMs);

test("F12 into a document of a collapsed file selects the document's row in the Symbols view, with the focus in the editor", async () => {
    const { page } = await openWorkbench();
    const errors = collectErrors(page);
    await dropAndWait(page, { 'shapes.fake': shapes });
    await openCircle(page, drawing, 'Draw');

    await findWord(page, 'uses Shapes.Shape.Area', 'Shapes.Shape.Area').click();
    await page.keyboard.press('F12');

    expect(await readUntil(() => readActiveTab(page), 'Shape.code')).toBe('Shape.code');
    expect(await readUntil(() => readSelectedRows(page), ['Shape'])).toEqual(['Shape']);
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.monaco-editor')))).toBe(true);
    expect(errors).toEqual([]);
}, testTimeoutMs);

test("a click on a member's row keeps the member's row selected while its class's document opens", async () => {
    const { page } = await openWorkbench();

    await openCircle(page, drawing, 'Draw');
    // waits for a reveal of the class's row, which would come after the document's tab
    await Bun.sleep(1000);

    expect(await readSelectedRows(page)).toEqual(['Draw']);
}, testTimeoutMs);

test("a member's row stays selected when another file opens right after the click on the row", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'drawing.fake': drawing });
    await expandRows(page, 'drawing.fake', 'Drawing', 'Circle');
    const [worker] = page.workers();
    // replies to `open` after the click and to each `list` a bit late, because the view's selection is empty while the
    // tree lists its rows again
    await worker.evaluate(() => {
        const handle = self.onmessage!.bind(self);
        self.onmessage = event => {
            if (event.data.method === 'open') {
                Object.assign(self, { finishOpen: () => handle(event) });
            } else {
                setTimeout(() => handle(event), event.data.method === 'list' ? 200 : 0);
            }
        };
    });
    await dropFiles(page, { 'shapes.fake': shapes });
    await waitForEngineCalls(page, 'open', 2);

    await findRow(page, 'Draw').click();
    await worker.evaluate(() => (self as unknown as { finishOpen: () => void }).finishOpen());
    await waitForTabs(page, 'About', 'Circle.code');
    await waitForEngineReplies(page, 'list', 3);
    // waits for a reveal of the class's row, which would come after the listings
    await Bun.sleep(1000);

    expect(await readSelectedRows(page)).toEqual(['Draw']);
}, testTimeoutMs);

test("a switch to another document's tab selects that document's row in the Symbols view", async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'shapes.fake': shapes });
    await expandRows(page, 'shapes.fake', 'Shapes');
    await findRow(page, 'Shape').dblclick();
    await dropFiles(page, { 'drawing.fake': drawing });
    await expandRows(page, 'drawing.fake', 'Drawing', 'Circle');
    await findRow(page, 'Draw').click();
    await waitForTabs(page, 'About', 'Shape.code', 'Circle.code');

    await findTab(page, 'Shape.code').click();

    expect(await readUntil(() => readSelectedRows(page), ['Shape'])).toEqual(['Shape']);

    await findTab(page, 'Circle.code').click();

    expect(await readUntil(() => readSelectedRows(page), ['Circle'])).toEqual(['Circle']);
}, testTimeoutMs);

test('a switch to the tab of the second of 2 classes with the same name selects the second class', async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'boxes.fake': 'fake\nnamespace Boxes\n class Apple\n class Box first\n class Box second\n' });
    await expandRows(page, 'boxes.fake', 'Boxes');
    await findRows(page).filter({ hasText: 'second' }).dblclick();
    await waitForTabs(page, 'About', 'Box.code');
    await findRow(page, 'Apple').click();
    await waitForTabs(page, 'About', 'Box.code', 'Apple.code');

    await findTab(page, 'Box.code').click();

    const selected = findRows(page).and(page.locator('[aria-selected="true"]')).locator('.label-description');
    expect(await readUntil(() => selected.allTextContents(), ['second'])).toEqual(['second']);
}, testTimeoutMs);

test("a namespace whose name looks like another row's path keeps its rows", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { test: { extensions: ['.test'], serve: serveOuterEngine } });
    await dropFiles(page, { 'names.test': '' });

    await expandRows(page, 'names.test', 'Outer', 'Outer/1/class Inner');

    expect(await readRowTexts(page)).toEqual(['names.test', 'Outer', 'Inner', 'Outer/1/class Inner', 'Hidden']);
}, testTimeoutMs);

test("a switch back to a clicked member's document selects its class while the tree lists its rows again", async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'shapes.fake': shapes });
    await expandRows(page, 'shapes.fake', 'Shapes');
    await findRow(page, 'Shape').dblclick();
    await dropFiles(page, { 'drawing.fake': drawing });
    await expandRows(page, 'drawing.fake', 'Drawing', 'Circle');
    await findRow(page, 'Draw').click();
    await waitForTabs(page, 'About', 'Shape.code', 'Circle.code');
    await findTab(page, 'Shape.code').click();
    await readUntil(() => readSelectedRows(page), ['Shape']);
    // replies to each `list` late, because the view's selection is empty while the tree lists its rows again
    await page.workers()[0].evaluate(() => {
        const handle = self.onmessage!.bind(self);
        self.onmessage = event => void setTimeout(() => handle(event), event.data.method === 'list' ? 1000 : 0);
    });
    await dropFiles(page, { 'other.fake': shapes });

    await findTab(page, 'Circle.code').click();

    expect(await readUntil(() => readSelectedRows(page), ['Circle'])).toEqual(['Circle']);
}, testTimeoutMs);

test("Symbols view shows the listing's note on the file's row and each missing file below 1 row at the top until the file opens", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'drawing.fake': drawing });
    await expandRows(page, 'drawing.fake');
    const collapsed = ['2 files not loaded', 'drawing.fake 1 class left out', 'Drawing'];
    expect(await readUntil(() => readRowTexts(page), collapsed)).toEqual(collapsed);

    await expandRows(page, '2 files not loaded');
    const before = await readRowTexts(page);
    const icons = await Promise.all(['2 files not loaded', 'drawing.notes'].map(label => {
        return findRow(page, label).locator('.custom-view-tree-node-item-icon').getAttribute('class');
    }));
    await dropFiles(page, { 'shapes.fake': shapes });

    expect(before).toEqual([collapsed[0], 'drawing.notes not loaded', 'shapes.fake not loaded', ...collapsed.slice(1)]);
    expect(icons).toEqual([expect.stringContaining('codicon-warning'), expect.stringContaining('codicon-library')]);
    const after = ['1 file not loaded', 'drawing.notes not loaded', ...collapsed.slice(1), 'shapes.fake'];
    expect(await readUntil(() => readRowTexts(page), after)).toEqual(after);
}, testTimeoutMs);

test('a file that 2 collapsed files miss has 1 row, whose tooltip has both files', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'b.fake': usesShapes, 'a.fake': usesShapes });

    const collapsed = ['1 file not loaded', 'a.fake', 'b.fake'];
    expect(await readUntil(() => readRowTexts(page), collapsed)).toEqual(collapsed);
    await expandRows(page, '1 file not loaded');

    expect(await readRowTexts(page)).toEqual(['1 file not loaded', 'shapes.fake not loaded', 'a.fake', 'b.fake']);
    await findRow(page, 'shapes.fake').hover();
    const hover = page.locator('.monaco-hover-content').filter({ hasText: 'Needed by' });
    expect(await hover.textContent()).toBe('Needed by a.fake, b.fake');
}, testTimeoutMs);

test('a companion that 2 files miss has a row for each of them', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'a.fake': 'fake\nneeds game.notes\n', 'b.fake': 'fake\nneeds game.notes\n' });
    await expandRows(page, '2 files not loaded');

    const rowTexts = ['2 files not loaded', 'game.notes not loaded', 'game.notes not loaded', 'a.fake', 'b.fake'];
    expect(await readRowTexts(page)).toEqual(rowTexts);
}, testTimeoutMs);

test("missing files' row goes away when the last missing file opens or the file that needs it closes", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'a.fake': usesShapes });
    await expandRows(page, '1 file not loaded');

    await dropFiles(page, { 'shapes.fake': shapes });
    expect(await readUntil(() => readRowTexts(page), ['a.fake', 'shapes.fake'])).toEqual(['a.fake', 'shapes.fake']);

    await closeWithMenu(page, 'shapes.fake');
    await findRow(page, '1 file not loaded').waitFor();
    await closeWithMenu(page, 'a.fake');
    expect(await readUntil(() => readRowTexts(page), [])).toEqual([]);
}, testTimeoutMs);

test("missing files' row stays expanded with a missing file selected while the file opens again and the count changes", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'a.fake': 'fake\nneeds a.notes\n' });
    await expandRows(page, '1 file not loaded');
    const chooser = page.waitForEvent('filechooser');
    await findRow(page, 'a.notes').click();
    await (await chooser).setFiles([]);
    const readShownTexts = await watchRowTexts(page);

    await dropFiles(page, { 'a.fake': 'fake\nneeds a.notes\nneeds b.notes\n' });

    const after = ['2 files not loaded', 'a.notes not loaded', 'b.notes not loaded', 'a.fake'];
    expect(await readUntil(() => readRowTexts(page), after)).toEqual(after);
    expect(await readUntil(() => readSelectedRows(page), ['a.notes'])).toEqual(['a.notes']);
    const shownTexts = ['1 file not loaded, a.notes, a.fake', '2 files not loaded, a.notes, b.notes, a.fake'];
    // waits because the page can have the last rows before its next frame, which collects them
    expect(await readUntil(readShownTexts, shownTexts)).toEqual(shownTexts);
}, testTimeoutMs);

test("missing files' row stays collapsed after Collapse All while the count changes", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'a.fake': usesShapes });
    await expandRows(page, '1 file not loaded', 'a.fake');

    await findPaneHeader(page, 'Symbols').hover();
    await page.getByRole('button', { name: 'Collapse All' }).click();
    expect(await readUntil(() => readRowTexts(page), ['1 file not loaded', 'a.fake'])).toEqual(['1 file not loaded', 'a.fake']);
    await dropFiles(page, { 'b.fake': 'fake\nneeds b.notes\n' });

    const after = ['2 files not loaded', 'a.fake', 'b.fake'];
    expect(await readUntil(() => readRowTexts(page), after)).toEqual(after);
    expect(await findRow(page, '2 files not loaded').getAttribute('aria-expanded')).toBe('false');
}, testTimeoutMs);

test("missing files' row is expanded after an odd number of clicks while files open", async () => {
    const { page } = await openWorkbench();
    const errors = collectErrors(page);
    await dropFiles(page, { 'a.fake': usesShapes });
    // clicks at a place because the tree can reuse a row's element for another row before a click on the element
    const { x, y, width, height } = (await findRow(page, '1 file not loaded').locator('.monaco-tl-twistie').boundingBox())!;

    // clicks an odd number of times without waiting for the rows of the files in between
    for (const index of Array(5).keys()) {
        await dropFiles(page, { [`b${index}.fake`]: `fake\nneeds b${index}.notes\n` });
        await page.mouse.click(x + width / 2, y + height / 2);
    }

    const names = ['b0', 'b1', 'b2', 'b3', 'b4'];
    const expected = [
        '6 files not loaded',
        ...names.map(name => `${name}.notes not loaded`),
        'shapes.fake not loaded',
        'a.fake',
        ...names.map(name => `${name}.fake`),
    ];
    expect(await readUntil(() => readRowTexts(page), expected)).toEqual(expected);
    expect(errors).toEqual([]);
}, testTimeoutMs);

test("Delete key doesn't close a file while the missing files' row is selected", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'a.fake': usesShapes });

    await findRow(page, '1 file not loaded').click();
    await findRow(page, 'shapes.fake').waitFor();
    await page.keyboard.press('Delete');
    const chooser = page.waitForEvent('filechooser');
    await findRow(page, 'shapes.fake').click();
    await (await chooser).setFiles([]);
    await page.keyboard.press('Delete');
    await dropFiles(page, { 'b.fake': usesShapes });
    await findRow(page, 'b.fake').waitFor();

    expect(await readRowTexts(page)).toEqual(['1 file not loaded', 'shapes.fake not loaded', 'a.fake', 'b.fake']);
}, testTimeoutMs);

test('Symbols view lists the rows that the engine added after the file opened', async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'growing.fake': 'fake\nnote all read\nclass First\nlater 2 class Second\n method Draw\nclass Third\n' });

    await expandRows(page, 'growing.fake');
    const before = ['growing.fake still reading', 'First', 'Third'];
    expect(await readUntil(() => readRowTexts(page), before)).toEqual(before);

    const after = ['growing.fake all read', 'First', 'Second', 'Third'];
    expect(await readUntil(() => readRowTexts(page), after)).toEqual(after);
    await expandRows(page, 'Second');
    expect(await readRowTexts(page)).toEqual([...after.slice(0, 3), 'Draw', 'Third']);
}, testTimeoutMs);

test("a collapsed file's row shows the note of each new listing", async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'growing.fake': 'fake\nnote all read\nclass First\nlater 2 class Second\n' });

    await expandRows(page, 'growing.fake');
    await findRow(page, 'growing.fake').locator('.monaco-tl-twistie').click();
    const before = ['growing.fake still reading'];
    expect(await readUntil(() => readRowTexts(page), before)).toEqual(before);

    const after = ['growing.fake all read'];
    expect(await readUntil(() => readRowTexts(page), after)).toEqual(after);
}, testTimeoutMs);

test('an added row keeps the row below it expanded, another row selected with its document and the scroll position', async () => {
    const { page } = await openWorkbench();
    await dropAndWait(page, { 'growing.fake': growing });
    await expandRows(page, 'growing.fake');
    // scrolls to the last row with the key because the click on the twistie before it gave the view the focus
    await page.keyboard.press('End');
    await expandRows(page, 'Nested');
    await page.keyboard.press('End');
    await findRow(page, 'Zeta').click();
    await waitForTabs(page, 'About', 'Zeta.code');
    const before = await readRowTexts(page);

    await findRow(page, 'Middle').waitFor();
    // waits for a scroll or a reveal of another row, which would come after the listing
    await Bun.sleep(1000);
    const after = await readRowTexts(page);

    // skips the file's row, which stays at the view's top
    expect(after[1]).toBe(before[1]);
    // the added row moves the last row out of the view
    expect(before.slice(-4)).toEqual(['Nested', 'Inner', 'Zeta', 'Zoom']);
    expect(after.slice(-4)).toEqual(['Middle', 'Nested', 'Inner', 'Zeta']);
    expect(await readSelectedRows(page)).toEqual(['Zeta']);
    expect(await readTabs(page)).toEqual([aboutTab, { label: 'Zeta.code', isPreview: true }]);
}, testTimeoutMs);

test("Open Files passes the extensions of the engines' manifests to the browser's file dialog", async () => {
    const { page } = await openWorkbench();
    // leaves the Java engine out because the dialog takes any file while an engine has magics
    await startWithEngines(page, { fake: null });
    const chooser = page.waitForEvent('filechooser');

    await findOpenFilesButton(page).click();

    expect(await (await chooser).element().getAttribute('accept')).toBe('.fake');
}, testTimeoutMs);

test('Open Folder lists the fake files of the folder and its subfolders', async () => {
    const folder = writeFiles({ 'bin/drawing.fake': drawing, 'bin/lib/shapes.fake': shapes, 'bin/readme.txt': 'A text file.' });
    const { page } = await openWorkbench();

    await chooseFiles(page, 'Open Folder', `${folder}/bin`);

    const rowTexts = ['1 file not loaded', 'drawing.fake', 'shapes.fake'];
    expect(await readUntil(() => readRowTexts(page), rowTexts)).toEqual(rowTexts);
}, testTimeoutMs);

test("drop lists a folder's fake files past the first 100 entries and leaves out the files that the engine doesn't claim", async () => {
    const { page } = await openWorkbench();
    const many = Array.from({ length: 120 }, (_, index) => [`bin/many/file${index}.fake`, shapes]);

    await dropFiles(page, {
        ...Object.fromEntries(many),
        'bin/notes.txt': drawing,
        'bin/other.fake': 'A text file.',
        'bin/lib/shapes.fake': shapes,
        'drawing.fake': drawing,
    });
    // waits for the rows of the 122 files and the missing files' row
    await findRows(page).and(page.locator('[aria-setsize="123"]')).first().waitFor();

    expect((await readRowTexts(page)).slice(0, 5)).toEqual(['1 file not loaded', 'drawing.fake', 'file0.fake', 'file1.fake', 'file2.fake']);
}, testTimeoutMs);

test("drop of a file that no engine opens shows a warning with the file's name", async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'notes.txt': 'A text file.' });

    expect(await readWarnings(page, "No engine opens 'notes.txt'.")).toEqual(["No engine opens 'notes.txt'."]);
}, testTimeoutMs);

test("Open Files with files that no engine opens shows 1 warning with the files' names", async () => {
    const { page } = await openWorkbench();

    await chooseFiles(page, 'Open Files', { 'a.txt': '', 'drawing.fake': drawing, 'b.txt': '' });
    await findRow(page, 'drawing.fake').waitFor();

    expect(await readWarnings(page, "No engine opens 'a.txt' or 'b.txt'.")).toEqual(["No engine opens 'a.txt' or 'b.txt'."]);
}, testTimeoutMs);

test('Open Folder without a file that an engine opens shows a warning', async () => {
    const folder = writeFiles({ 'bin/readme.txt': 'A text file.', 'bin/lib/notes.txt': 'A text file.' });
    const { page } = await openWorkbench();

    await chooseFiles(page, 'Open Folder', `${folder}/bin`);

    expect(await readWarnings(page, 'No file in the folder can be opened.')).toEqual(['No file in the folder can be opened.']);
}, testTimeoutMs);

test('file opened again from the same path replaces the open file', async () => {
    const { page } = await openWorkbench();
    await chooseFiles(page, 'Open Files', { 'drawing.fake': drawing });
    await expandRows(page, 'drawing.fake');

    await chooseFiles(page, 'Open Files', { 'drawing.fake': shapes });

    const rowTexts = ['drawing.fake', 'Shapes'];
    expect(await readUntil(() => readRowTexts(page), rowTexts)).toEqual(rowTexts);
    await closeLastFile(page, 'drawing.fake');
}, testTimeoutMs);

test("file's row stays expanded while the file opens again from the same path", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { test: testEngine });
    await chooseFiles(page, 'Open Files', { 'delayed.test': '' });
    await expandRows(page, 'delayed.test');
    const readShownTexts = await watchRowTexts(page);

    await chooseFiles(page, 'Open Files', { 'delayed.test': '' });
    await waitForEngineReplies(page, 'open', 2);
    await expandRows(page, 'delayed.test');
    // waits for the new file's listing because the old file's rows show until then
    await waitForEngineReplies(page, 'list', 2);

    expect(await readShownTexts()).toEqual(['delayed.test, Listed']);
}, testTimeoutMs);

test("file's row stays expanded while the file opens again after another file of the same pick", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { test: testEngine });
    const files = { 'another.test': '', 'delayed.test': '' };
    await chooseFiles(page, 'Open Files', files);
    await findRow(page, 'delayed.test').waitFor();
    await expandRows(page, 'delayed.test');
    const readShownTexts = await watchRowTexts(page);

    await chooseFiles(page, 'Open Files', files);
    await waitForEngineReplies(page, 'open', 4);
    await expandRows(page, 'delayed.test');

    expect(await readShownTexts()).toEqual(['another.test, delayed.test, Listed']);
}, testTimeoutMs);

test('file dropped twice back to back has 1 row and 1 open file in the engine', async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'drawing.fake': drawing });
    await dropFiles(page, { 'drawing.fake': drawing });
    await dropFiles(page, { 'shapes.fake': shapes });

    const rowTexts = ['1 file not loaded', 'drawing.fake', 'shapes.fake'];
    expect(await readUntil(() => readRowTexts(page), rowTexts)).toEqual(rowTexts);
    await closeWithMenu(page, 'drawing.fake');
    await closeLastFile(page, 'shapes.fake');
}, testTimeoutMs);

test("Close on a file's row removes the file and keeps the engine's worker for the other file", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'drawing.fake': drawing, 'shapes.fake': shapes });
    // waits for the row that shows up last because the tree can otherwise reuse the element of drawing.fake's row for
    // the other file right before the click
    await findRow(page, '1 file not loaded').waitFor();
    await expandRows(page, 'drawing.fake');

    await closeWithMenu(page, 'drawing.fake');

    expect(await readRowTexts(page)).toEqual(['shapes.fake']);
    expect(listEngineWorkers(page)).toEqual(['/engines/fake/worker.js']);
}, testTimeoutMs);

test("engine's worker stops after the Delete key closes the last file", async () => {
    const { page, violations } = await openWorkbench();
    await dropFiles(page, { 'shapes.fake': shapes });

    await closeLastFile(page, 'shapes.fake');
    await findOpenFilesButton(page).waitFor();

    expect(listEngineWorkers(page)).toEqual([]);
    expect(violations).toEqual([]);
}, testTimeoutMs);

test('Cmd+Backspace closes a file on a Mac, like in the explorer of VS Code', async () => {
    const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
    const { page } = await openWorkbench('dark', { userAgent });
    await dropFiles(page, { 'shapes.fake': shapes, 'drawing.fake': drawing });

    await findRow(page, 'shapes.fake').click();
    await page.keyboard.press('Meta+Backspace');
    await findRow(page, 'shapes.fake').waitFor({ state: 'detached' });

    const rowTexts = ['2 files not loaded', 'drawing.fake'];
    expect(await readUntil(() => readRowTexts(page), rowTexts)).toEqual(rowTexts);
}, testTimeoutMs);

test("Delete key doesn't close a file while a symbol's row or no row is selected", async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.fake': shapes });
    await expandRows(page, 'shapes.fake');

    await findRow(page, 'Shapes').click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Delete');
    await dropFiles(page, { 'drawing.fake': drawing });

    const rowTexts = ['1 file not loaded', 'drawing.fake', 'shapes.fake', 'Shapes', 'Shape'];
    expect(await readUntil(() => readRowTexts(page), rowTexts)).toEqual(rowTexts);
}, testTimeoutMs);

test("row of a file that the engine can't open shows the engine's error text", async () => {
    const { page } = await openWorkbench();

    await dropFiles(page, { 'broken.fake': 'fake\nnonsense\n' });
    await findRow(page, 'broken.fake').waitFor();

    expect(await readRowTexts(page)).toEqual(["broken.fake The fake engine can't read the line 'nonsense' of broken.fake."]);
    expect(await findRow(page, 'broken.fake').getAttribute('aria-expanded')).toBeNull();
}, testTimeoutMs);

test("drop opens the other files when an engine crashes on a file or doesn't load and shows the error on that file's row", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, {
        fake: null,
        gone: { extensions: ['.gone'] },
        test: { extensions: ['.test'], serve: serveTestEngine },
    });

    await dropFiles(page, { 'a.fake': shapes, 'crash.test': '', 'missing.gone': '', 'z.fake': shapes });
    await findRow(page, 'z.fake').waitFor();

    expect(await readRowTexts(page)).toEqual(['a.fake', `crash.test ${crashText}`, `missing.gone ${notLoadedText}`, 'z.fake']);
}, testTimeoutMs);

test("file that didn't open because the engine's worker script didn't load opens on the next try", async () => {
    const { page } = await openWorkbench();
    const workerScript = '**/engines/fake/worker.js';
    await page.route(workerScript, route => route.abort());

    await dropAndWait(page, { 'shapes.fake': shapes });
    const failedRows = await readRowTexts(page);
    await page.unroute(workerScript);
    await dropFiles(page, { 'shapes.fake': shapes });

    expect(failedRows).toEqual([`shapes.fake ${notLoadedText}`]);
    expect(await readUntil(() => readRowTexts(page), ['shapes.fake'])).toEqual(['shapes.fake']);
}, testTimeoutMs);

test("file's row shows while a later file of the same drop still opens", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { test: { extensions: ['.test'], serve: serveTestEngine } });

    await dropFiles(page, { 'a.test': '', 'slow.test': '' });
    await findRow(page, 'a.test').waitFor();

    expect(await readRowTexts(page)).toEqual(['a.test']);
}, testTimeoutMs);

test("expanding a file's row lists the file again after the engine refused the listing before", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { test: { extensions: ['.test'], serve: serveTestEngine } });
    await dropFiles(page, { 'flaky.test': '' });
    // waits for the listing that starts when the file opens because expanding the row would otherwise use the same
    // listing
    await waitForEngineReplies(page, 'list');
    const twistie = findRow(page, 'flaky.test').locator('.monaco-tl-twistie');

    await twistie.click();
    await findRow(page, 'flaky.test').locator('.label-description').filter({ hasText: "The test engine can't list flaky.test." }).waitFor();
    await twistie.click();
    await expandRows(page, 'flaky.test');

    const rowTexts = ['flaky.test', 'Listed'];
    expect(await readUntil(() => readRowTexts(page), rowTexts)).toEqual(rowTexts);
}, testTimeoutMs);

test("file opens in the first engine of the site's index that claims the file", async () => {
    const { page } = await openWorkbench();
    await startWithEngines(page, { early: { extensions: ['.fake'], serve: serveTestEngine }, fake: null });

    await dropFiles(page, { 'shapes.fake': shapes });
    await expandRows(page, 'shapes.fake');

    expect(await readRowTexts(page)).toEqual(['shapes.fake', 'Listed']);
}, testTimeoutMs);

test("empty Symbols view shows the error of an engine that didn't load while files open in the other engines", async () => {
    const { page } = await openWorkbench();

    await startWithEngines(page, { broken: null, fake: null });
    const texts = await page.locator('.welcome-view-content p').allTextContents();
    await dropFiles(page, { 'shapes.fake': shapes });
    await findRow(page, 'shapes.fake').waitFor();

    expect(texts.at(-1)).toBe("The site couldn't load the engine 'broken' (the site doesn't have /engines/broken/manifest.json).");
}, testTimeoutMs);

test("policy violation inside an engine's worker reaches the page's violations", async () => {
    const { page, violations } = await openWorkbench();
    await dropFiles(page, { 'shapes.fake': shapes });
    await findRow(page, 'shapes.fake').waitFor();

    const reported = page.waitForEvent('console', message => message.text().includes('Content Security Policy'));

    await page.workers()[0].evaluate(() => fetch('https://example.com/data').catch(() => undefined));
    await reported;

    expect(violations).toEqual(['Content Security Policy violation of connect-src by https://example.com/data']);
}, testTimeoutMs);
