import { writeTokens } from '#contract/document';
import { EngineError, failed, ok } from '#contract/reply';
import { readRows } from '#contract/rows';
import { beforeEach, expect, mock, test } from 'bun:test';
import { zipFile } from '../shared/zip-testing';
import { createJavaHandlers } from './handlers';
import { classFile, useJavaEngine } from './testing';

const connect = useJavaEngine();

// fails the import of the disassembler's chunk like a lost connection, before each test because Bun doesn't run the
// function of a failed mock again
beforeEach(() => {
    mock.module('./bytecode', () => {
        throw new Error('The chunk failed to load.');
    });
});

test("java handlers refuse 2 bytecode reads at once while the disassembler's chunk doesn't load and still write a row's Java", async () => {
    const handlers = createJavaHandlers();
    const { signal } = new AbortController();
    const jar = new File([zipFile([{ name: 'a/B.class', bytes: classFile({ name: 'a/B' }) }])], 'app.jar');
    await handlers.open(1, jar.name, jar, signal);
    const [row] = readRows((await handlers.list(1, signal)).value!).filter(found => found.name === 'B');

    const refusals = await Promise.all([handlers.read(1, row.key, 'bytecode', signal), handlers.read(1, row.key, 'bytecode', signal)]);

    const refusal = failed("The Java engine couldn't load its disassembler: The chunk failed to load.");
    expect(refusals).toEqual([refusal, refusal]);
    expect((await handlers.read(1, row.key, 'java', signal)).value?.text).toContain('class B');
});

test("java engine refuses a bytecode read while the disassembler's chunk doesn't load and imports the chunk again on the next read", async () => {
    const engine = connect();
    const jar = new File([zipFile([{ name: 'a/B.class', bytes: classFile({ name: 'a/B' }) }])], 'app.jar');
    const fileId = await engine.open(jar.name, jar);
    const [row] = readRows(await engine.list(fileId)).filter(found => found.name === 'B');

    const refusal = await engine.read(fileId, row.key, 'bytecode').catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(EngineError);
    expect((refusal as EngineError).message).toBe("The Java engine couldn't load its disassembler: The chunk failed to load.");

    mock.module('./bytecode', () => ({ writeBytecode: () => ok(writeTokens('class B {\n}\n', [], [])) }));

    expect((await engine.read(fileId, row.key, 'bytecode')).text).toBe('class B {\n}\n');
});
