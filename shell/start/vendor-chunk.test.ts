import { expect, test } from 'bun:test';
import { build, type Rolldown } from 'vite';

// builds like `vite build`, because `bun test` sets NODE_ENV to test, which makes Vite build for development
process.env.NODE_ENV = 'production';

// builds the page in memory with `change` applied to its main module's code and returns the page's chunks
async function buildChunks(change: (code: string) => string = code => code): Promise<Rolldown.OutputChunk[]> {
    const { output } = (await build({
        configFile: `${import.meta.dirname}/../vite.config.ts`,
        logLevel: 'silent',
        build: { write: false },
        plugins: [{ name: 'change-main', transform: (code, id) => (id.endsWith('/shell/main.ts') ? change(code) : undefined) }],
    })) as Rolldown.RolldownOutput;

    return output.filter(file => file.type === 'chunk');
}

test("the vendor chunk keeps its name when the page's main module changes, and leaves the lazy packages out", async () => {
    const before = await buildChunks();
    const after = await buildChunks(code => `${code}\nconsole.debug('changed');\n`);
    const vendor = before.find(chunk => chunk.name === 'vendor');
    const lazyModules = before.filter(chunk => chunk.isDynamicEntry).map(chunk => chunk.facadeModuleId);

    expect(vendor?.fileName).toStartWith('assets/vendor-');
    expect(after.map(chunk => chunk.fileName)).toContain(vendor!.fileName);
    expect(after.map(chunk => chunk.fileName)).not.toEqual(before.map(chunk => chunk.fileName));
    expect(vendor!.moduleIds.filter(id => lazyModules.includes(id))).toEqual([]);
}, 120000);
