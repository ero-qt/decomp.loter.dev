import { findRow, missingView } from '#contract/checking';
import { type Document, formatTarget, readTokens, type Token } from '#contract/document';
import type { Engine } from '#contract/engine';
import { EngineError } from '#contract/reply';
import { findDocumentRow, readRows, type Row } from '#contract/rows';
import { modifiersOf } from '#contract/symbols';
import { expect, mock, setDefaultTimeout, spyOn, test } from 'bun:test';
import { fixture } from './fixture';
import { createJavaHandlers } from './handlers';
import { useJavaEngine } from './testing';
import * as tokens from './tokens';

const connect = useJavaEngine();
const defaultSettings = { hideEmptySuper: true, lineLength: 160 };
setDefaultTimeout(60000);

interface OpenJar {
    fileId: number;
    rows: Row[];
    targetOf(path: string): string;
    read(path: string): Promise<Document>;
}

async function openJar(engine: Engine, file: File): Promise<OpenJar> {
    const fileId = await engine.open(file.name, file);
    const rows = readRows(await engine.list(fileId));
    const targetOf = (path: string) => formatTarget({ fileId, key: findRow(rows, path, file.name).key });

    return { fileId, rows, targetOf, read: path => engine.read(fileId, findRow(rows, path, file.name).key, 'java') };
}

// finds the tokens whose text is the word, in the text's order
function findTokens(document: Document, word: string): Token[] {
    return readTokens(document).filter(({ start, length }) => document.text.slice(start, start + length) === word);
}

function isDeclaration(token: Token | undefined): boolean {
    return token !== undefined && modifiersOf(token.flags).includes('declaration');
}

// reads the document of every class of an open file and lists the rows that the documents don't declare
async function readDocuments(engine: Engine, fileId: number) {
    const rows = readRows(await engine.list(fileId));
    const documents = new Map<number, Document>();
    const undeclared: string[] = [];
    for (const [index, row] of rows.entries()) {
        const documentIndex = findDocumentRow(rows, index);
        if (documentIndex === undefined) {
            continue;
        }
        if (!documents.has(documentIndex)) {
            documents.set(documentIndex, await engine.read(fileId, rows[documentIndex].key, 'java'));
        }

        const target = formatTarget({ fileId, key: row.key });
        if (!readTokens(documents.get(documentIndex)!).some(token => token.target === target && isDeclaration(token))) {
            undeclared.push(`${row.name}${row.detail}`);
        }
    }

    return { rows, documents: [...documents.values()], undeclared };
}

test("java engine's documents declare every row of both fixture JARs", async () => {
    const engine = connect();
    for (const file of [fixture.file, fixture.linked.file]) {
        expect((await readDocuments(engine, await engine.open(file.name, file))).undeclared).toEqual([]);
    }
});

test.each([
    [{ hideEmptySuper: false }, '\tpublic Main() {\n\t}\n', '\tpublic Main() {\n\t\tsuper();\n\t}\n'],
    [{ lineLength: 40 }, 'return shape.area() > 10.0 ? "large" : "small";\n', 'return shape.area() > 10.0\n\t\t\t? "large"\n'],
])('java engine writes the Java of the open files with %j, still declares every row and writes the defaults after a change back', async (
    changed,
    defaultText,
    changedText,
) => {
    const engine = connect();
    const main = await openJar(engine, fixture.file);
    const shapes = await openJar(engine, fixture.linked.file);
    const fileIds = [main.fileId, shapes.fileId];
    const readAll = () => Promise.all(fileIds.map(fileId => readDocuments(engine, fileId)));
    const before = await readAll();
    const { text } = await main.read('drawing.Main');
    expect(text).toContain(defaultText);
    expect(text).not.toContain(changedText);

    await engine.configure({ ...defaultSettings, ...changed });

    const after = await readAll();
    expect((await main.read('drawing.Main')).text).toContain(changedText);
    expect(after.map(({ undeclared }) => undeclared)).toEqual([[], []]);
    expect(after.map(({ rows }) => rows)).toEqual(before.map(({ rows }) => rows));

    await engine.configure(defaultSettings);

    expect(await readAll()).toEqual(before);
});

test('java engine only moves the line breaks and still declares every row for any whole number as the line length', async () => {
    const engine = connect();
    const { fileId } = await openJar(engine, fixture.file);
    const readWithLength = async (lineLength: number) => {
        await engine.configure({ ...defaultSettings, lineLength });
        const { documents, undeclared } = await readDocuments(engine, fileId);
        const code = documents.map(({ text }) => text.replaceAll(/\s/g, ''));
        const words = documents.map(document => readTokens(document).map(({ start, length, kind, flags, target }) => {
            return [document.text.slice(start, start + length), kind, flags, target];
        }));

        return { code, words, locals: documents.map(({ locals }) => locals), undeclared };
    };
    const expected = await readWithLength(160);
    expect(expected.undeclared).toEqual([]);

    for (const lineLength of [1, 0, -5, 2 ** 31 - 1, 2 ** 31, 99999999999, 1e21]) {
        expect(await readWithLength(lineLength)).toEqual(expected);
    }
});

test('java engine writes the same bytecode after each setting changes', async () => {
    const engine = connect();
    const { fileId, rows } = await openJar(engine, fixture.file);
    const { key } = findRow(rows, 'drawing.Main', fixture.file.name);
    const [java, bytecode] = [await engine.read(fileId, key, 'java'), await engine.read(fileId, key, 'bytecode')];

    await engine.configure({ hideEmptySuper: false, lineLength: 40 });

    expect(await engine.read(fileId, key, 'java')).not.toEqual(java);
    expect(await engine.read(fileId, key, 'bytecode')).toEqual(bytecode);
});

test('changed settings apply to the first Java document and end with the handlers that got them', async () => {
    const { signal } = new AbortController();
    const readMain = async (handlers: ReturnType<typeof createJavaHandlers>) => {
        await handlers.open(1, fixture.file.name, fixture.file, signal);
        const { key } = findRow(readRows((await handlers.list(1, signal)).value!), 'drawing.Main', fixture.file.name);

        return (await handlers.read(1, key, 'java', signal)).value!.text;
    };
    const changed = createJavaHandlers();
    await changed.configure?.({ hideEmptySuper: false, lineLength: 40 }, signal);

    const changedText = await readMain(changed);
    const defaultText = await readMain(createJavaHandlers());

    expect(changedText).toContain('super();');
    expect(changedText).toContain('return shape.area() > 10.0\n');
    expect(defaultText).not.toContain('super();');
    expect(defaultText).toContain('return shape.area() > 10.0 ? "large" : "small";\n');
});

test('java engine writes records, sealed interfaces, pattern switches and anonymous classes', async () => {
    const jar = await openJar(connect(), fixture.file);
    const main = (await jar.read('drawing.Main')).text;

    expect((await jar.read('drawing.Circle')).text).toContain('public record Circle(double radius) implements Shape {\n');
    expect((await jar.read('drawing.Named')).text).toContain('public sealed interface Named permits Color, Level {\n');
    expect(main).toContain('\t\treturn switch (value) {\n\t\t\tcase Circle circle -> "circle of " + circle.radius() + " cm";\n');
    expect(main).toContain('\t\tRunnable task = new Runnable() {\n');
    expect(main.endsWith('}\n')).toBe(true);
});

test("java engine indents a class's members with 1 tab and their statements with 2 and keeps the tokens on their words", async () => {
    const jar = await openJar(connect(), fixture.file);
    const main = await jar.read('drawing.Main');

    expect(main.text).toContain('\n\tpublic static String classify(Shape shape) {\n\t\treturn shape.area() > 10.0 ? "large" : "small";\n\t}\n');
    expect(main.text).not.toMatch(/^\t* /m);
    expect(findTokens(main, 'classify')).toMatchObject([{ kind: 'method', target: jar.targetOf('drawing.Main.classify') }]);
    expect(findTokens(main, 'area')).toMatchObject([{ kind: 'method', target: '|shapes/Shape#area#()D' }]);
});

test('java engine points the tokens of JDK symbols at their keys outside the open files', async () => {
    const main = await (await openJar(connect(), fixture.file)).read('drawing.Main');

    expect(findTokens(main, 'String')[0]).toMatchObject({ kind: 'class', target: '|java/lang/String' });
    expect(findTokens(main, 'trim')).toMatchObject([{ kind: 'method', target: '|java/lang/String#trim#()Ljava/lang/String;' }]);
});

test('java engine writes the declarations of parameters and locals and declares a catch variable at its first use', async () => {
    const main = await (await openJar(connect(), fixture.file)).read('drawing.Main');
    const localOf = (word: string) => main.locals[Number(findTokens(main, word)[0].target!.slice(2))];

    expect(['shape', 'values', 'total', 'name'].map(localOf)).toEqual(['Shape shape', 'int[] values', 'int total', 'String name']);
    expect(isDeclaration(findTokens(main, 'error')[0])).toBe(true);
    expect(findTokens(main, 'error')[0].target).toStartWith('L:');
});

test("java engine points a record's accessor and its constructor's parameters at the component's row", async () => {
    const jar = await openJar(connect(), fixture.file);
    const circle = await jar.read('drawing.Circle');
    const main = await jar.read('drawing.Main');
    const radius = jar.targetOf('drawing.Circle.radius');

    expect(findTokens(circle, 'radius').map(token => token.target)).toEqual([radius, radius, radius, radius]);
    expect(findTokens(main, 'radius')).toMatchObject([{ kind: 'field', target: radius }]);
});

test("java engine points an inherited field at the base class's row in another open JAR", async () => {
    const engine = connect();
    const drawing = await openJar(engine, fixture.file);
    const shapes = await openJar(engine, fixture.linked.file);

    expect(findTokens(await drawing.read('drawing.Box'), 'sides')).toMatchObject([{ kind: 'field', target: shapes.targetOf('shapes.Base.sides') }]);
});

test("java engine refuses to read a closed file, a view that it doesn't have, a missing key and a row without its own document", async () => {
    const engine = connect();
    const { fileId, rows } = await openJar(engine, fixture.file);
    const main = findRow(rows, 'drawing.Main', fixture.file.name).key;
    const classify = findRow(rows, 'drawing.Main.classify', fixture.file.name).key;
    const refusals = [
        engine.read(fileId, main, missingView),
        engine.read(fileId, rows.length, 'java'),
        engine.read(fileId, classify, 'java'),
        engine.read(fileId, findRow(rows, 'drawing', fixture.file.name).key, 'java'),
    ];
    for (const refusal of refusals) {
        await expect(refusal).rejects.toBeInstanceOf(EngineError);
    }

    await engine.close(fileId);
    await expect(engine.read(fileId, main, 'java')).rejects.toBeInstanceOf(EngineError);
});

test("java engine refuses a read whose tokens it can't map", async () => {
    const jar = await openJar(connect(), fixture.file);
    spyOn(tokens, 'mapTokens').mockRejectedValue(new Error('The token is broken.'));

    try {
        await expect(jar.read('drawing.Point')).rejects.toBeInstanceOf(EngineError);
    } finally {
        mock.restore();
    }
});
