import { testLoadFailure } from '#contract/conformance-testing';
import { useInThreadWorker } from '#contract/in-thread-worker';
import { failed, ok } from '#contract/reply';
import { expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LoadError } from '../shared/loading';
import { findBuiltFolder } from './build';
import { mountInMemory, unpackBundle } from './files';
import { elfFixture } from './fixture';
import { createNativeHandlers } from './handlers';
import type { NativeModule } from './module';
import { connectNative, loadTestModule, readFixture, useNativeEngine } from './testing';

const connect = useNativeEngine();
await loadTestModule();

// serves the engine with a loader that fails like a lost connection as often as `failures` and then loads the module
function connectWithFailures(failures: number) {
    let failed = 0;
    async function loadFailing(): Promise<NativeModule> {
        if (failed < failures) {
            failed++;
            throw new LoadError("The native engine couldn't load rizin.mjs: 503 Service Unavailable");
        }

        return loadTestModule();
    }

    useInThreadWorker(() => createNativeHandlers(loadFailing, mountInMemory));

    return connectNative();
}

testLoadFailure('native engine', connectWithFailures, elfFixture, 120000);

test('native engine opens elf, pe and thin and fat mach-o files and closes them', async () => {
    const engine = connect();
    const names = ['shapes-x64.so', 'shapes-a64.so', 'shapes-x86.so', 'shapes.dll', 'shapes-x86.dll', 'shapes-arm64.dylib', 'shapes-fat.dylib'];

    for (const name of names) {
        const file = await readFixture(name);

        await engine.close(await engine.open(file.name, file));
    }
}, 120000);

test('native engine refuses a file that only starts like an elf', async () => {
    const engine = connect();
    const broken = new File([`\x7fELF${'not an elf file, '.repeat(4)}`], 'broken.so');

    await expect(engine.open(broken.name, broken)).rejects.toThrow("broken.so isn't a readable ELF, PE or Mach-O file.");
});

test('native engine refuses a pe that only imports mscoree.dll', async () => {
    const engine = connect();
    const stub = await readFixture('managed-stub.exe');

    const refusal = 'managed-stub.exe only imports mscoree.dll, so its code is .NET IL and not machine code.';

    await expect(engine.open(stub.name, stub)).rejects.toThrow(refusal);
}, 120000);

test('native engine refuses calls for a closed file', async () => {
    const handlers = createNativeHandlers(loadTestModule, mountInMemory);
    const signal = new AbortController().signal;
    const file = await readFixture('shapes-x64.so');
    const refusal = failed("The native engine doesn't have an open file with the id 1.");

    expect(await handlers.open(1, file.name, file, signal)).toEqual(ok(undefined));
    expect(await handlers.close(1, signal)).toEqual(ok(undefined));
    expect(await handlers.close(1, signal)).toEqual(refusal);
    expect(await handlers.list(1, signal)).toEqual(refusal);
    expect(await handlers.read(1, 0, 'c', signal)).toEqual(refusal);
    expect(await handlers.listStrings(1, signal)).toEqual(refusal);
    expect(await handlers.provide(1, 'shapes.pdb', file, signal)).toEqual(refusal);
}, 120000);

test("native engine refuses a closed file's names before it loads its module", async () => {
    let loads = 0;
    const handlers = createNativeHandlers(() => {
        loads++;

        return loadTestModule();
    }, mountInMemory);
    const signal = new AbortController().signal;
    const refusal = failed("The native engine doesn't have an open file with the id 9.");

    expect(await handlers.loadNames(9, new Blob([]), new Blob([]))).toEqual(refusal);
    expect(await handlers.close(9, signal)).toEqual(refusal);
    expect(await handlers.list(9, signal)).toEqual(refusal);
    expect(loads).toBe(0);
});

test('a failed load of the module becomes a failed reply, and the next call loads it again', async () => {
    const module = await loadTestModule();
    const refusal = "The native engine couldn't load rizin.mjs: 404 Not Found";
    let loads = 0;
    const handlers = createNativeHandlers(async () => {
        loads++;
        if (loads === 1) {
            throw new LoadError(refusal);
        }

        return module;
    }, mountInMemory);
    const file = await readFixture('shapes-x64.so');
    const signal = new AbortController().signal;

    expect(await handlers.open(1, file.name, file, signal)).toEqual(failed(refusal));
    expect(await handlers.open(1, file.name, file, signal)).toEqual(ok(undefined));
}, 120000);

test.each([
    ['common', 'shapes-x64.so'],
    ['windows', 'shapes.dll'],
])('a failed fetch of the %s databases becomes a failed reply, and the next open fetches them again', async (name, fixture) => {
    const module = await loadTestModule();
    const bundle = `share/${name}.bundle`;
    const fetches: string[] = [];
    let isFailing = true;
    const flaky: NativeModule = {
        ...module,
        async fetchFile(path) {
            fetches.push(path);
            if (isFailing && path === bundle) {
                throw new LoadError(`The native engine couldn't load ${path}: 503 Service Unavailable`);
            }

            return module.fetchFile(path);
        },
    };
    const handlers = createNativeHandlers(async () => flaky, mountInMemory);
    const file = await readFixture(fixture);
    const signal = new AbortController().signal;

    expect(await handlers.open(1, file.name, file, signal)).toEqual(failed(`The native engine couldn't load ${bundle}: 503 Service Unavailable`));
    isFailing = false;
    expect(await handlers.open(1, file.name, file, signal)).toEqual(ok(undefined));
    expect(fetches.filter(path => path === bundle)).toHaveLength(2);
}, 120000);

test('open fetches the common databases before an elf file, and the windows databases once before the first pe file', async () => {
    const module = await loadTestModule();
    const calls: string[] = [];
    const watched: NativeModule = {
        ...module,
        async fetchFile(path) {
            calls.push(path);

            return module.fetchFile(path);
        },
        openSession(session, path) {
            calls.push('openSession');

            return module.openSession(session, path);
        },
    };
    const handlers = createNativeHandlers(async () => watched, mountInMemory);
    const signal = new AbortController().signal;
    const elf = await readFixture('shapes-x64.so');
    const pe = await readFixture('shapes.dll');

    await handlers.open(1, elf.name, elf, signal);
    await handlers.open(2, pe.name, pe, signal);
    await handlers.open(3, pe.name, pe, signal);

    expect(calls.filter(call => call.startsWith('share/') || call === 'openSession')).toEqual([
        'share/common.bundle',
        'openSession',
        'share/windows.bundle',
        'openSession',
        'openSession',
    ]);
}, 120000);

test("the module's databases come in a common bundle and a windows bundle with the dll tables and windows' types", async () => {
    const share = join(await findBuiltFolder(), 'share');
    const common = unpackBundle(await Bun.file(join(share, 'common.bundle')).bytes()).map(file => file.path);
    const windows = unpackBundle(await Bun.file(join(share, 'windows.bundle')).bytes()).map(file => file.path);

    expect(readdirSync(share).sort()).toEqual(['common.bundle', 'windows.bundle']);
    expect(common).toContain('rizin/types/functions-libc.sdb');
    expect(common.filter(path => path.includes('/dll/') || path.includes('windows'))).toEqual([]);
    expect(windows).toContain('rizin/types/functions-windows.sdb');
    expect(windows.filter(path => !path.startsWith('rizin/format/dll/') && !path.includes('windows'))).toEqual([]);
    expect([...common, ...windows].filter(path => /dll\/[^/]*[A-Z]|avr/.test(path))).toEqual([]);
}, 60 * 60 * 1000);

test("the module's fetch of a missing file throws a load error", async () => {
    const module = await loadTestModule();

    await expect(module.fetchFile('missing.txt')).rejects.toBeInstanceOf(LoadError);
}, 120000);
