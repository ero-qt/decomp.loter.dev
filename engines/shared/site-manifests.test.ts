import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSiteManifests } from '../site-manifests';

let folder: string;

beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'engines-'));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

function writeManifest(folderName: string, id: string) {
    const views = [{ id: 'code', title: 'Code', extension: '.code', language: 'plaintext' }];

    mkdirSync(join(folder, folderName));
    writeFileSync(join(folder, folderName, 'manifest.json'), JSON.stringify({ id, name: folderName, extensions: ['.bin'], views }));
}

test("readSiteManifests throws for a manifest whose id isn't its folder's name", () => {
    writeManifest('first', 'first');
    writeManifest('second', 'other');

    expect(() => readSiteManifests(folder)).toThrow("the manifest in engines/second has the id 'other'");
});

test('readSiteManifests leaves out the fake engine and a folder without a manifest', () => {
    writeManifest('fake', 'fake');
    writeManifest('first', 'first');
    writeManifest('second', 'second');
    mkdirSync(join(folder, 'unfinished'));

    expect(readSiteManifests(folder).map(({ id }) => id).sort()).toEqual(['first', 'second']);
});
