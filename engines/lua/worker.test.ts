import { connectEngine } from '#contract/queue';
import { readRows } from '#contract/rows';
import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { fixture } from './fixture';

const siteFolder = new URL('../../artifacts/site/engines/lua/', import.meta.url);

test("built worker decompiles a file in the decompiler's built worker and lists its functions", async () => {
    const engine = connectEngine(fileURLToPath(new URL('worker.js', siteFolder)), { timeLimitMs: 60000, cancelLimitMs: 1000 });
    const fileId = await engine.open(fixture.file.name, fixture.file);
    const names = readRows(await engine.list(fileId)).map(row => row.name);
    await engine.close(fileId);

    expect(names).toEqual(['shapes.lua', 'multiply', 'sum', 'Shape.new', 'Shape.area', 'Shape.scale', 'makeCounter', 'describe']);
});

for (const name of ['worker.js', 'part-worker.js']) {
    test(`built ${name} doesn't have a path of the machine that built it`, async () => {
        const script = await Bun.file(new URL(name, siteFolder)).text();

        expect(script.includes(process.cwd())).toBe(false);
    });
}
