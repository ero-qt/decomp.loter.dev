import { expect, test } from 'bun:test';
import { readVendorCommits } from './build';

const notices = await Bun.file(new URL('../../third-party-notices.md', import.meta.url)).text();

test('notices link the commits of UndertaleModTool and Underanalyzer that the build compiles', () => {
    const linked = [...notices.matchAll(/github\.com\/UnderminersTeam\/\w+\/tree\/([0-9a-f]{40})/g)].map(([, commit]) => commit);

    expect(linked).toEqual(readVendorCommits().split('\n'));
});

test('notices have a section for each library of the GameMaker engine and the text of the Mozilla Public License', () => {
    for (const name of ['UndertaleModLib', 'Underanalyzer', 'SharpZipLib', 'Magick.NET', 'Mozilla Public License 2.0']) {
        expect(notices).toContain(`\n## ${name}\n`);
    }
});
