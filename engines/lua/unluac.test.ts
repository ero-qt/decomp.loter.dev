import { expect, test } from 'bun:test';
import { decompileRich } from 'unluac-js';
import { files } from './fixture';
import { findCompileCommand } from './fixture/build';
import { loadUnluac } from './unluac';

const cases = [
    { file: files.lua51, dialect: 'lua5.1' },
    { file: files.lua51Stripped, dialect: 'lua5.1' },
    { file: files.lua54, dialect: 'lua5.4' },
    { file: files.luajit, dialect: 'luajit' },
    { file: files.luajitStripped, dialect: 'luajit' },
];

for (const { file, dialect } of cases) {
    test(`unluac-js decompiles every function of ${file.name}`, async () => {
        const result = await decompileRich(await file.bytes());

        expect(result).toMatchObject({ kind: 'source', dialect, failedProtos: [] });
        // the main function, the 7 named functions and the counter
        expect(result.protos).toHaveLength(9);
        expect(result.source).toContain('"héllo ✓"');
    });

    test(`unluac-js decompiles ${file.name} to a source that its own compiler compiles`, async () => {
        const { source } = await decompileRich(await file.bytes());
        // passes `-` because the compilers then read the source from stdin and write the bytecode to stdout
        const { exitCode, stdout, stderr } = Bun.spawnSync(findCompileCommand(file.name, '-', '-'), { stdin: Buffer.from(source) });

        expect(stderr.toString()).toBe('');
        expect(exitCode).toBe(0);
        expect(stdout.length).toBeGreaterThan(0);
    });

    test(`unluac-js gives the lines of each named function of ${file.name}`, async () => {
        const { source, protos } = await decompileRich(await file.bytes());
        const lines = source.split('\n');
        // leaves out the main function, whose name is the source file's
        const named = protos.filter(({ id, name }) => id !== 0 && name);

        expect(named).toHaveLength(7);
        for (const { name, generatedLineStart, generatedLineEnd } of named) {
            // replaces the colon because the name of `Shape:area` is `Shape.area`
            expect(lines[generatedLineStart! - 1].replace(':', '.')).toContain(`function ${name}(`);
            expect(lines[generatedLineEnd! - 1]).toBe('end');
        }
    });
}

for (const file of [files.lua51, files.lua54, files.luajit]) {
    test(`unluac-js keeps the names of functions, parameters and locals in ${file.name}`, async () => {
        const { source, protos } = await decompileRich(await file.bytes());
        const words = new Set(source.match(/\w+/g));
        const locals = ['greeting', 'corners', 'left', 'right', 'total', 'index', 'factor', 'count', 'step', 'shape', 'rows', 'name', 'amount'];

        expect(protos.slice(1).flatMap(({ name }) => name ?? []).sort()).toEqual([
            'Shape.area',
            'Shape.new',
            'Shape.scale',
            'describe',
            'makeCounter',
            'multiply',
            'sum',
        ]);
        expect(locals.filter(name => !words.has(name))).toEqual([]);
    });
}

test("decompiled text doesn't show the source's path or any other comment", async () => {
    const decompile = await loadUnluac();
    const { source } = await decompile(await files.lua51.bytes());

    expect(source).not.toContain('shapes.lua');
    expect(source).not.toContain('--');
});
