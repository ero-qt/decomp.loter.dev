import { expect, test } from 'bun:test';
import { closeDialog, readLines, readUntil, readWordColor, waitForTabs, writeSettings } from '../../shell/testing/editor-testing';
import { listOtherHostRequests, startWorkbench, testTimeoutMs } from '../../shell/testing/page-testing';
import { dropFiles, expandRows, findRow } from '../../shell/testing/tree-testing';
import { readFixture } from './testing';

const openWorkbench = startWorkbench();
const shapes = await (await readFixture('shapes.wasm')).bytes();
const headerLine = '(func $area (param $width i32) (param $height i32) (result i32)';
const wasmFiles = /\/engines\/wasm\/(?!manifest\.json)/;
const parserChunk = /\/engines\/wasm\/parser-[^/]+\.js$/;

test("dropped module lists its sections, and a click on a function opens its WAT with the theme's colors", async () => {
    const { page, violations, requests } = await openWorkbench();

    await dropFiles(page, { 'shapes.wasm': shapes });
    await expandRows(page, 'shapes.wasm', 'Functions');
    await findRow(page, 'area').click();
    await waitForTabs(page, 'About', 'area.wat');

    expect(await readUntil(async () => (await readLines(page)).includes(headerLine), true)).toBe(true);
    expect(await readUntil(() => readWordColor(page, headerLine, '$area'), '#dcd2a5')).toBe('#dcd2a5');
    expect(await readUntil(() => readWordColor(page, headerLine, 'func'), '#609fd2')).toBe('#609fd2');
    expect(await readUntil(() => readWordColor(page, headerLine, 'i32'), '#56c9a2')).toBe('#56c9a2');
    expect(await readUntil(() => readWordColor(page, 'local.get $width', '$width'), '#b2ddc1')).toBe('#b2ddc1');
    expect(violations).toEqual([]);
    expect(listOtherHostRequests(page, requests)).toEqual([]);
}, testTimeoutMs);

test('a Tab Size of 2 in the settings indents the open WAT with 2 spaces for each level', async () => {
    const { page } = await openWorkbench();
    await dropFiles(page, { 'shapes.wasm': shapes });
    await expandRows(page, 'shapes.wasm', 'Functions');
    await findRow(page, 'perimeter').click();
    await waitForTabs(page, 'About', 'perimeter.wat');
    const readBlock = async () => (await readLines(page)).filter(line => /block|br /.test(line));
    const defaultLines = ['    block $label0', '        br $label0'];
    expect(await readUntil(readBlock, defaultLines)).toEqual(defaultLines);

    await writeSettings(page, '"editor.tabSize": 2');
    await closeDialog(page);

    const expected = ['  block $label0', '    br $label0'];
    expect(await readUntil(readBlock, expected)).toEqual(expected);
}, testTimeoutMs);

test('workbench loads the wasm worker, its parser and the WAT grammar only after a drop', async () => {
    const { page, requests } = await openWorkbench();
    const startRequests = [...requests];

    await dropFiles(page, { 'shapes.wasm': shapes });
    await expandRows(page, 'shapes.wasm', 'Functions');
    await findRow(page, 'area').click();
    await readUntil(async () => requests.some(url => /\/wat\.tmLanguage/.test(url)), true);

    expect(startRequests.filter(url => wasmFiles.test(url))).toEqual([]);
    expect(requests.some(url => url.endsWith('/engines/wasm/worker.js'))).toBe(true);
    expect(requests.filter(url => parserChunk.test(url))).toHaveLength(1);
    expect(requests.filter(url => /\/wat\.tmLanguage/.test(url)).length).toBeGreaterThanOrEqual(1);
}, testTimeoutMs);
