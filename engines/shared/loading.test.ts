import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchBytes, importModule, LoadError, loadOnce, loadPart } from './loading';

test('loadOnce calls the loader again after a rejection and keeps the first load that works', async () => {
    let calls = 0;
    const load = loadOnce(async () => {
        calls++;
        if (calls === 1) {
            throw new LoadError('The chunk failed to load.');
        }

        return calls;
    });

    await expect(load()).rejects.toThrow('The chunk failed to load.');
    expect(await load()).toBe(2);
    expect(await load()).toBe(2);
    expect(calls).toBe(2);
});

test("loadPart returns what the loader returns and throws a load error with the engine's name and what didn't load", async () => {
    expect(await loadPart(async () => 42, 'its reader', 'Text')).toBe(42);

    // the last reason is like the error of the .NET runtime when it ends, which isn't an `Error`
    for (const reason of [new Error('Failed to fetch'), 'Failed to fetch', { name: 'ExitStatus', message: 'Failed to fetch' }]) {
        const error = await loadPart(() => Promise.reject(reason), 'its reader', 'Text').catch((error: unknown) => error);

        expect(error).toBeInstanceOf(LoadError);
        expect((error as LoadError).message).toBe("The Text engine couldn't load its reader: Failed to fetch");
    }
});

test('loadPart throws a load error when the loader throws before it returns a promise', async () => {
    const load = () => {
        throw new TypeError('Invalid URL');
    };

    const error = await loadPart(load, 'its reader', 'Text').catch((error: unknown) => error);

    expect(error).toBeInstanceOf(LoadError);
    expect((error as LoadError).message).toBe("The Text engine couldn't load its reader: Invalid URL");
});

test('fetchBytes reads a file and throws a load error that names a file that is missing', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'loading-'));
    writeFileSync(join(folder, 'files.txt'), 'x86');

    expect(new TextDecoder().decode(await fetchBytes(pathToFileURL(join(folder, 'files.txt')), 'the file list', 'native'))).toBe('x86');
    const missing = await fetchBytes(pathToFileURL(join(folder, 'missing.txt')), 'sleigh/missing.txt', 'native').catch((error: unknown) => error);

    expect(missing).toBeInstanceOf(LoadError);
    expect((missing as LoadError).message).toStartWith("The native engine couldn't load sleigh/missing.txt: ");
});

test('importModule imports a module and throws a load error that names a module that is missing', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'loading-'));
    writeFileSync(join(folder, 'part.mjs'), 'export const answer = 42;');

    expect(await importModule<{ answer: number }>(pathToFileURL(join(folder, 'part.mjs')).href, 'part.mjs', 'native')).toMatchObject({ answer: 42 });
    await expect(importModule(pathToFileURL(join(folder, 'missing.mjs')).href, 'missing.mjs', 'native')).rejects.toBeInstanceOf(LoadError);
});
