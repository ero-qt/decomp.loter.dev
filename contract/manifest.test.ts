import { expect, test } from 'bun:test';
import { matchesFile, maxMagicBytes, readManifest, readStart, type Setting } from './manifest';

const manifest = {
    id: 'dotnet',
    name: '.NET',
    extensions: ['.dll', '.exe'],
    views: [
        { id: 'csharp', title: 'C#', extension: '.cs', language: 'csharp' },
        { id: 'il', title: 'IL', extension: '.il', language: 'il' },
    ],
};

const asyncAwait: Setting = { type: 'boolean', default: true, description: 'Decompile async methods.' };
const lineLength: Setting = { type: 'integer', default: 160, description: 'The line length.' };
const languageVersion: Setting = { type: 'string', default: 'C# 9', enum: ['C# 8', 'C# 9'], description: 'The version of C#.' };
const settings = { id: 'c#', title: 'C#', properties: { asyncAwait, lineLength } };

test('readManifest returns a manifest that follows the rules', () => {
    expect(readManifest(manifest)).toEqual(manifest);
});

test("readManifest returns whether an engine's files depend on each other", () => {
    expect(readManifest({ ...manifest, hasLinkedFiles: true }).hasLinkedFiles).toBe(true);
    expect(readManifest(manifest).hasLinkedFiles).toBeUndefined();
});

test("readManifest returns whether a tab shows the row above the document's row", () => {
    expect(readManifest({ ...manifest, showsParentOnTabs: true }).showsParentOnTabs).toBe(true);
    expect(readManifest(manifest).showsParentOnTabs).toBeUndefined();
    expect(() => readManifest({ ...manifest, showsParentOnTabs: 'yes' })).toThrow("showsParentOnTabs isn't a boolean");
});

test("readManifest returns whether an engine's documents follow the member order", () => {
    expect(readManifest({ ...manifest, sortsMembers: true }).sortsMembers).toBe(true);
    expect(readManifest(manifest).sortsMembers).toBeUndefined();
    expect(() => readManifest({ ...manifest, sortsMembers: 'yes' })).toThrow("sortsMembers isn't a boolean");
});

test("readManifest returns a memory limit and refuses one that isn't a positive whole number", () => {
    expect(readManifest({ ...manifest, memoryLimitBytes: 1000 }).memoryLimitBytes).toBe(1000);
    expect(readManifest(manifest).memoryLimitBytes).toBeUndefined();
    for (const memoryLimitBytes of [0, -1, 1.5, 2 ** 53, '1000']) {
        expect(() => readManifest({ ...manifest, memoryLimitBytes })).toThrow("memoryLimitBytes isn't a positive whole number");
    }
});

test("readManifest returns a time limit and refuses one that isn't a positive whole number", () => {
    expect(readManifest({ ...manifest, timeLimitMs: 150000 }).timeLimitMs).toBe(150000);
    expect(readManifest(manifest).timeLimitMs).toBeUndefined();
    for (const timeLimitMs of [0, -1, 1.5, 2 ** 53, '1000']) {
        expect(() => readManifest({ ...manifest, timeLimitMs })).toThrow("timeLimitMs isn't a positive whole number");
    }
});

test("readManifest returns a cancel limit and refuses one that isn't a positive whole number", () => {
    expect(readManifest({ ...manifest, cancelLimitMs: 10000 }).cancelLimitMs).toBe(10000);
    expect(readManifest(manifest).cancelLimitMs).toBeUndefined();
    for (const cancelLimitMs of [0, -1, 1.5, 2 ** 53, '1000']) {
        expect(() => readManifest({ ...manifest, cancelLimitMs })).toThrow("cancelLimitMs isn't a positive whole number");
    }
});

test("readManifest returns a priority and refuses one that isn't a whole number", () => {
    expect(readManifest({ ...manifest, priority: -2 }).priority).toBe(-2);
    expect(readManifest(manifest).priority).toBeUndefined();
    for (const priority of [1.5, Number.NaN, '1']) {
        expect(() => readManifest({ ...manifest, priority })).toThrow("priority isn't a whole number");
    }
});

test("readManifest returns the texts of the About tab's table and refuses one that isn't a string", () => {
    const read = readManifest({ ...manifest, formats: '.NET assemblies', fileNote: 'and files without an extension' });

    expect([read.formats, read.fileNote]).toEqual(['.NET assemblies', 'and files without an extension']);
    expect(readManifest(manifest).formats).toBeUndefined();
    expect(() => readManifest({ ...manifest, formats: 3 })).toThrow("formats isn't a string");
    expect(() => readManifest({ ...manifest, fileNote: false })).toThrow("fileNote isn't a string");
});

test("readManifest returns an engine's settings and refuses a setting whose default isn't of its type", () => {
    const properties = { asyncAwait: { ...asyncAwait, default: 'true' } };

    expect(readManifest({ ...manifest, settings }).settings).toEqual(settings);
    expect(readManifest(manifest).settings).toBeUndefined();
    expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow("the default of setting 'asyncAwait' isn't a boolean");
    for (const value of [1.5, Number.NaN, Infinity, '160', true]) {
        const properties = { lineLength: { ...lineLength, default: value } };

        expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(
            "the default of setting 'lineLength' isn't a whole number",
        );
    }
});

test('readManifest returns an integer setting with any whole number as its default', () => {
    for (const value of [0, -5, 2 ** 31, 2 ** 53, 1e21]) {
        const properties = { lineLength: { ...lineLength, default: value } };

        expect(readManifest({ ...manifest, settings: { ...settings, properties } }).settings?.properties).toEqual(properties);
    }
});

test("readManifest returns a string setting with its values and refuses a default that isn't one of them", () => {
    const versionSettings = { ...settings, properties: { asyncAwait, languageVersion } };

    expect(readManifest({ ...manifest, settings: versionSettings }).settings).toEqual(versionSettings);
    for (const value of ['C# 10', 'c# 9', '', 9, ['C# 9'], null, undefined]) {
        const properties = { languageVersion: { ...languageVersion, default: value } };

        expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(
            "the default of setting 'languageVersion' isn't one of its values",
        );
    }
});

test.each([
    [undefined, "the enum of setting 'languageVersion' isn't a list"],
    ['C# 9', "the enum of setting 'languageVersion' isn't a list"],
    [['C# 8', 'C# 9', 10], "value 2 of setting 'languageVersion' isn't a string"],
    [[], "setting 'languageVersion' doesn't have a value"],
    [[null], "value 0 of setting 'languageVersion' isn't a string"],
    [['C# 9', 'C# 8', 'C# 9'], "setting 'languageVersion' has the value 'C# 9' twice"],
])('readManifest refuses a string setting with the values %j', (values, message) => {
    const properties = { languageVersion: { ...languageVersion, enum: values } };

    expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(message);
});

test('readManifest returns a string setting with 1 value and with values that only differ in case or spaces', () => {
    for (const values of [['C# 9'], [''], ['C# 9', 'c# 9', 'C# 9 ', '']]) {
        const properties: Record<string, Setting> = {
            languageVersion: { type: 'string', default: values.at(-1)!, enum: values, description: 'The version of C#.' },
        };

        expect(readManifest({ ...manifest, settings: { ...settings, properties } }).settings?.properties).toEqual(properties);
    }
});

test("readManifest refuses the labels and descriptions of a string setting's values", () => {
    for (const key of ['enumItemLabels', 'enumDescriptions']) {
        const properties = { languageVersion: { ...languageVersion, [key]: ['8', '9'] } };

        expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(
            `setting 'languageVersion' has the unknown key '${key}'`,
        );
    }
});

test("readManifest keeps the settings' names, defaults and order", () => {
    const json = `{
        "id": "c#",
        "title": "C#",
        "properties": {
            "usings": { "type": "boolean", "default": false, "description": "Write usings." },
            "__proto__": { "type": "boolean", "default": true, "description": "Write prototypes." },
            "lineLength": { "type": "integer", "default": 0, "description": "The line length." },
            "version": { "type": "string", "enum": ["C# 9", "C# 8"], "default": "C# 8", "description": "The version." },
            "asyncAwait": { "type": "boolean", "default": false, "description": "" }
        }
    }`;
    const read = readManifest({ ...manifest, settings: JSON.parse(json) });

    expect(JSON.stringify(read.settings)).toBe(JSON.stringify(JSON.parse(json)));
    expect(readManifest(read)).toEqual(read);
});

test('readManifest returns a settings section without a setting', () => {
    expect(readManifest({ ...manifest, settings: { ...settings, properties: {} } }).settings?.properties).toEqual({});
});

test("readManifest refuses a setting without a default and puts the setting's name in the error", () => {
    for (const value of [undefined, null, 0]) {
        const properties = { asyncAwait, usings: { ...asyncAwait, default: value } };

        expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow("the default of setting 'usings' isn't a boolean");
    }
    for (const value of [undefined, null]) {
        const properties = { asyncAwait, width: { ...lineLength, default: value } };

        expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(
            "the default of setting 'width' isn't a whole number",
        );
    }
});

test("readManifest refuses a setting with the name of the page's member order", () => {
    const properties = { asyncAwait, memberOrder: asyncAwait };

    expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(
        "setting 'memberOrder' has the same name as the page's member order",
    );
});

test("readManifest refuses a setting whose type isn't boolean, integer or string", () => {
    for (const type of ['array', 'number', undefined]) {
        const properties = { asyncAwait: { ...asyncAwait, type } };

        expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(
            "the type of setting 'asyncAwait' isn't 'boolean', 'integer' or 'string'",
        );
    }
});

test("readManifest returns the magics and refuses one that isn't 1 to 16 bytes in lowercase hex digits", () => {
    expect(readManifest({ ...manifest, magics: ['4d5a', 'cafebabe'] }).magics).toEqual(['4d5a', 'cafebabe']);
    expect(readManifest(manifest).magics).toBeUndefined();
    for (const magic of ['', '4d5', '4D5A', '0x4d', '00'.repeat(17)]) {
        expect(() => readManifest({ ...manifest, magics: [magic] })).toThrow(`the magic '${magic}' isn't 1 to 16 bytes in lowercase hex digits`);
    }
});

test("readStart reads a file's first 16 bytes", async () => {
    const bytes = [...Array(20).keys()];

    expect(await readStart(new Blob([new Uint8Array(bytes)]))).toEqual(new Uint8Array(bytes.slice(0, maxMagicBytes)));
    expect(await readStart(new Blob([new Uint8Array([1, 2])]))).toEqual(new Uint8Array([1, 2]));
});

test('matchesFile matches an extension without its case at the end of the name or a magic at the start of the bytes', () => {
    const native = readManifest({ ...manifest, magics: ['7f454c46'] });
    const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2]);

    expect(matchesFile(native, 'SHAPES.DLL', new Uint8Array())).toBe(true);
    expect(matchesFile(native, 'shapes.dll.txt', new Uint8Array())).toBe(false);
    expect(matchesFile(native, 'ls', elf)).toBe(true);
    expect(matchesFile(native, 'ls', elf.subarray(0, 3))).toBe(false);
    expect(matchesFile(native, 'ls', elf.subarray(1))).toBe(false);
});

test("readManifest refuses an engine's id or a view's id with other characters than a-z, 0-9 and -", () => {
    const views = [{ ...manifest.views[0], id: 'c/sharp' }];

    expect(() => readManifest({ ...manifest, id: '../Dotnet' })).toThrow("the id '../Dotnet' has other characters than a-z, 0-9 and -");
    expect(() => readManifest({ ...manifest, views })).toThrow("the id of view 0 'c/sharp' has other characters than a-z, 0-9 and -");
    expect(() => readManifest({ ...manifest, id: 'c#' })).toThrow("the id 'c#' has other characters than a-z, 0-9 and -");
    expect(() => readManifest({ ...manifest, views: [{ ...manifest.views[0], id: 'c#' }] })).toThrow(
        "the id of view 0 'c#' has other characters than a-z, 0-9 and -",
    );
});

test("readManifest refuses a settings section's id with other characters than a-z, 0-9, # and -", () => {
    for (const id of ['C#', 'c#.async', 'c #', 'c#\n', '']) {
        expect(() => readManifest({ ...manifest, settings: { ...settings, id } })).toThrow(
            `the id of the settings section '${id}' has other characters than a-z, 0-9, # and -`,
        );
    }
});

test('readManifest refuses an extension without a dot at its start', () => {
    const [csharp] = manifest.views;
    const views = [{ ...csharp, extension: 'cs' }];

    expect(() => readManifest({ ...manifest, extensions: ['dll'] })).toThrow("the extension 'dll' doesn't start with a dot");
    expect(() => readManifest({ ...manifest, views })).toThrow("the extension 'cs' doesn't start with a dot");
});

test('readManifest refuses a manifest without a view', () => {
    expect(() => readManifest({ ...manifest, views: [] })).toThrow("the manifest doesn't have a view");
});

test('readManifest refuses more than 31 views', () => {
    const views = Array.from({ length: 32 }, (_, index) => ({ ...manifest.views[0], id: `view-${index}`, extension: `.v${index}` }));

    expect(() => readManifest({ ...manifest, views: views.slice(0, 31) })).not.toThrow();
    expect(() => readManifest({ ...manifest, views })).toThrow('the manifest has more than 31 views');
});

test('readManifest refuses 2 views with the same id or the same extension', () => {
    const [csharp, il] = manifest.views;

    expect(() => readManifest({ ...manifest, views: [csharp, { ...il, id: 'csharp' }] })).toThrow("2 views have the id 'csharp'");
    expect(() => readManifest({ ...manifest, views: [csharp, { ...il, extension: '.cs' }] })).toThrow("2 views have the extension '.cs'");
});

test('readManifest refuses a value of the wrong type', () => {
    expect(() => readManifest({ ...manifest, name: 3 })).toThrow("the name isn't a string");
    expect(() => readManifest({ ...manifest, views: [{ id: 'csharp' }] })).toThrow("the title of view 0 isn't a string");
    expect(() => readManifest({ ...manifest, hasLinkedFiles: 'yes' })).toThrow("hasLinkedFiles isn't a boolean");
    expect(() => readManifest({ ...manifest, views: 'csharp' })).toThrow("the views isn't a list");
    expect(() => readManifest({ ...manifest, views: ['csharp'] })).toThrow("view 0 isn't an object");
    expect(() => readManifest({ ...manifest, settings: [] })).toThrow("the settings section isn't an object");
    expect(() => readManifest({ ...manifest, settings: null })).toThrow("the settings section isn't an object");
    expect(() => readManifest({ ...manifest, settings: { ...settings, properties: [asyncAwait] } })).toThrow(
        "the properties of the settings section isn't an object",
    );
    expect(() => readManifest({ ...manifest, settings: { id: 'c#' } })).toThrow("the title of the settings section isn't a string");
    expect(() => readManifest({ ...manifest, settings: { id: 'c#', title: 'C#' } })).toThrow(
        "the properties of the settings section isn't an object",
    );
    expect(() => readManifest({ ...manifest, settings: { ...settings, properties: { asyncAwait: true } } })).toThrow(
        "setting 'asyncAwait' isn't an object",
    );
    expect(() => readManifest({ ...manifest, settings: { ...settings, properties: { asyncAwait: { type: 'boolean', default: true } } } })).toThrow(
        "the description of setting 'asyncAwait' isn't a string",
    );
    expect(() => readManifest([])).toThrow("the manifest isn't an object");
    expect(() => readManifest(null)).toThrow("the manifest isn't an object");
});

test("readManifest refuses a key that a manifest, a view, a settings section or a setting doesn't have", () => {
    const views = [{ ...manifest.views[0], lang: 'csharp' }];

    expect(() => readManifest({ ...manifest, hasLinkedFile: true })).toThrow("the manifest has the unknown key 'hasLinkedFile'");
    expect(() => readManifest({ ...manifest, views })).toThrow("view 0 has the unknown key 'lang'");
    expect(() => readManifest({ ...manifest, settings: { ...settings, order: 1 } })).toThrow("the settings section has the unknown key 'order'");
    for (const [name, setting] of Object.entries(settings.properties)) {
        const properties = { [name]: { ...setting, enum: [setting.default] } };

        expect(() => readManifest({ ...manifest, settings: { ...settings, properties } })).toThrow(`setting '${name}' has the unknown key 'enum'`);
    }
});
