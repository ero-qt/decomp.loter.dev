import { expect, test } from 'bun:test';
import { startWorkbench, testTimeoutMs } from '../../shell/page-testing';
import { dropFiles, expandRows, readRowIcon, readRowTexts } from '../../shell/tree-testing';
import { fixture } from './fixture';

const openWorkbench = startWorkbench();
// the start of the method codicon's path, which the icon of a function's row draws
const functionIconPath = 'M4.69684 5.04043';

test("dropped Lua bytecode lists its script and the script's functions without a policy violation", async () => {
    const { page, violations } = await openWorkbench();

    await dropFiles(page, { 'shapes.luac': await fixture.file.bytes() });
    await expandRows(page, 'shapes.luac', 'shapes.lua');

    // the Symbols view sorts the functions by name
    expect(await readRowTexts(page)).toEqual([
        'shapes.luac',
        'shapes.lua',
        'describe',
        'makeCounter',
        'multiply',
        'Shape.area',
        'Shape.new',
        'Shape.scale',
        'sum',
    ]);
    expect(await readRowIcon(page, 'sum')).toContain(functionIconPath);
    expect(violations).toEqual([]);
}, testTimeoutMs);

test("page refuses dropped Lua bytecode when the decompiler's wasm file doesn't load and opens the next file", async () => {
    const { page } = await openWorkbench();
    // fails the first request like a server that is down for a moment
    await page.route('**/engines/lua/*.wasm', route => route.fulfill({ status: 503 }), { times: 1 });
    const bytes = await fixture.file.bytes();

    await dropFiles(page, { 'first.luac': bytes, 'second.luac': bytes });
    await expandRows(page, 'second.luac');

    expect(await readRowTexts(page)).toEqual([
        expect.stringMatching(/^first\.luac The Lua engine couldn't load its decompiler: ./),
        'second.luac',
        'shapes.lua',
    ]);
}, testTimeoutMs);
