import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { writeBrotliCopies } from './compress';

let folder: string;

beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'compress-'));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

test('writeBrotliCopies writes a brotli copy beside a file that the copy makes smaller, and skips small and random files', async () => {
    const script = 'export const answer = 42;\n'.repeat(500);
    mkdirSync(join(folder, 'assets'));
    writeFileSync(join(folder, 'assets', 'app.js'), script);
    writeFileSync(join(folder, 'small.txt'), 'tiny');
    writeFileSync(join(folder, 'random.bin'), crypto.getRandomValues(new Uint8Array(4096)));

    await writeBrotliCopies(folder);
    await writeBrotliCopies(folder);

    expect(brotliDecompressSync(readFileSync(join(folder, 'assets', 'app.js.br'))).toString()).toBe(script);
    expect(['small.txt.br', 'random.bin.br', 'assets/app.js.br.br'].filter(path => existsSync(join(folder, path)))).toEqual([]);
});
