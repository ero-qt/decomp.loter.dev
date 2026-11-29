import { expect, test } from 'bun:test';
import { disassembleFunction } from './disassembly';
import { mountInMemory } from './files';
import { loadTestModule, readFixture } from './testing';

const module = await loadTestModule();

test('big_sum, a function of 188,168 bytes, disassembles in less than 1.7 s after its analysis', async () => {
    const mounted = await mountInMemory(module.fs, '/files/disassembly-perf', 'binary', await readFixture('big-x64.so'));
    const session = module.newSession();
    module.openSession(session, mounted.path);
    const address = BigInt(module.listSymbols(session, 5).functions.find(found => found.name === 'big_sum')!.addr);
    module.prepareFunction(session, address);

    const start = performance.now();
    const disassembled = await disassembleFunction(module, session, { fileId: 1, address, findRow: () => undefined }, new AbortController().signal);
    const elapsedMs = performance.now() - start;
    module.freeSession(session);
    mounted.unmount();

    expect(disassembled.value!.text.split('\n').length).toBeGreaterThan(40000);
    expect(elapsedMs).toBeLessThan(1700);
}, 120000);
