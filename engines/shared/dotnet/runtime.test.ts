import { ok } from '#contract/reply';
import { expect, mock, test } from 'bun:test';
import { LoadError } from '../loading';
import { loadExportsOnce, useSettings } from './runtime';

function createRuntime() {
    return { exports: { Reset: mock() }, readMemoryBytes: () => 1 };
}

test('loadExportsOnce loads the runtime once and empties it once', async () => {
    const runtime = createRuntime();
    const loadRuntime = mock(async () => runtime);
    const loadExports = loadExportsOnce(loadRuntime, 'Text');

    expect(await loadExports()).toBe(runtime.exports);
    expect(await loadExports()).toBe(runtime.exports);
    expect(loadRuntime).toHaveBeenCalledTimes(1);
    expect(runtime.exports.Reset).toHaveBeenCalledTimes(1);
});

test("loadExportsOnce throws a load error with the engine's name and loads again with the next call", async () => {
    const runtime = createRuntime();
    const loadRuntime = mock(async () => runtime).mockRejectedValueOnce(new Error('Failed to fetch'));
    const loadExports = loadExportsOnce(loadRuntime, 'Text');

    const error = await loadExports().catch((error: unknown) => error);

    expect(error).toBeInstanceOf(LoadError);
    expect((error as LoadError).message).toBe("The Text engine couldn't load its runtime: Failed to fetch");
    expect(runtime.exports.Reset).not.toHaveBeenCalled();

    expect(await loadExports()).toBe(runtime.exports);
    expect(runtime.exports.Reset).toHaveBeenCalledTimes(1);
});

test('loadExportsOnce loads and empties the runtime once for 2 calls at once', async () => {
    const runtime = createRuntime();
    const loadRuntime = mock(async () => runtime);
    const loadExports = loadExportsOnce(loadRuntime, 'Text');

    expect(await Promise.all([loadExports(), loadExports()])).toEqual([runtime.exports, runtime.exports]);
    expect(loadRuntime).toHaveBeenCalledTimes(1);
    expect(runtime.exports.Reset).toHaveBeenCalledTimes(1);
});

test("loadExportsOnce throws the error of a runtime that it can't empty and empties the runtime with the next call", async () => {
    const crash = new Error('Out of bounds memory access');
    const runtime = createRuntime();
    runtime.exports.Reset.mockImplementationOnce(() => {
        throw crash;
    });
    const loadExports = loadExportsOnce(async () => runtime, 'Text');

    await expect(loadExports()).rejects.toBe(crash);
    expect(await loadExports()).toBe(runtime.exports);
    expect(runtime.exports.Reset).toHaveBeenCalledTimes(2);
});

test('useSettings loads the runtime with the first call and only writes the settings after a change', async () => {
    const loadExports = mock(async () => 'exports');
    const writeSettings = mock();
    const { configure, useExports } = useSettings(loadExports, { braces: { default: true }, warnings: { default: false } }, writeSettings);

    expect(configure({ warnings: true })).toEqual(ok(undefined));
    expect(loadExports).not.toHaveBeenCalled();

    expect(await useExports()).toBe('exports');
    await useExports();
    expect(writeSettings.mock.calls).toEqual([['exports', { braces: true, warnings: true }]]);

    configure({ braces: false });
    configure({ warnings: false });
    await Promise.all([useExports(), useExports()]);
    expect(writeSettings.mock.calls.slice(1)).toEqual([['exports', { braces: false, warnings: false }]]);
});

test('useSettings writes the defaults with the first call because the runtime can still have other values', async () => {
    const writeSettings = mock();
    const { useExports } = useSettings(async () => 'exports', { braces: { default: true } }, writeSettings);

    await useExports();

    expect(writeSettings.mock.calls).toEqual([['exports', { braces: true }]]);
});

test("useSettings writes a text setting's default and its changed value", async () => {
    const exports = { Configure: mock((languageVersion: string, asyncAwait: boolean) => {}) };
    const properties = { languageVersion: { default: 'C# 15' }, asyncAwait: { default: true } };
    const { configure, useExports } = useSettings(async () => exports, properties, (exports, settings) => {
        exports.Configure(settings.languageVersion, settings.asyncAwait);
    });

    await useExports();
    configure({ languageVersion: 'C# 5' });
    await useExports();

    expect(exports.Configure.mock.calls).toEqual([['C# 15', true], ['C# 5', true]]);
});

test("useSettings writes the values that change while the runtime loads and keeps them when the runtime doesn't load", async () => {
    const writeSettings = mock();
    const loads = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
    let loadCount = 0;
    const { configure, useExports } = useSettings(() => loads[loadCount++].promise, { braces: { default: true } }, writeSettings);

    const failed = useExports();
    configure({ braces: false });
    loads[0].reject(new Error('no runtime'));
    await expect(failed).rejects.toThrow('no runtime');
    expect(writeSettings).not.toHaveBeenCalled();

    const loaded = useExports();
    configure({ braces: true });
    configure({ braces: false });
    loads[1].resolve('exports');
    await loaded;
    expect(writeSettings.mock.calls).toEqual([['exports', { braces: false }]]);
});

test('useSettings writes the settings again with the next call when writing them failed', async () => {
    const crash = new Error('Out of bounds memory access');
    const writeSettings = mock().mockImplementationOnce(() => {
        throw crash;
    });
    const { useExports } = useSettings(async () => 'exports', { braces: { default: true } }, writeSettings);

    await expect(useExports()).rejects.toBe(crash);
    expect(await useExports()).toBe('exports');
    await useExports();
    expect(writeSettings.mock.calls).toEqual([['exports', { braces: true }], ['exports', { braces: true }]]);
});
