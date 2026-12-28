import { expect, mock, test } from 'bun:test';
import { LoadError } from '../loading';
import { loadExportsOnce } from './runtime';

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
