import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { siteHeaders } from '../shell/build/headers';
import { listChecksums } from './checksums';

const longCache = 'public, max-age=31536000, immutable';

interface ExpectedResponse {
    path: string;
    status: number;
    cacheControl: string | null;
    contentType?: string;
    /** The answer's encoding when the request only lists brotli in `Accept-Encoding`, or `undefined` for no check. */
    contentEncoding?: string | null;
}

// lists the responses that Apache sends with host/htaccess for a few files of the built site, for missing files and for
// a folder without an index, which Apache refuses to list. Expects a found file to come as brotli when the build wrote
// a brotli copy beside it.
function listExpectedResponses(siteFolder: string): ExpectedResponse[] {
    const hasBrotliCopy = (path: string) => existsSync(`${siteFolder}${path.endsWith('/') ? `${path}index.html` : path}.br`);
    const asset = readdirSync(`${siteFolder}/assets`).sort().find(name => hasBrotliCopy(`/assets/${name}`));
    const framework = readdirSync(`${siteFolder}/engines/dotnet/_framework`).sort().find(name => name.endsWith('.wasm'));
    const { folder: moduleFolder } = JSON.parse(readFileSync(`${siteFolder}/engines/native/module.json`, 'utf8'));

    const responses: ExpectedResponse[] = [
        { path: '/', status: 200, cacheControl: 'no-cache' },
        { path: '/favicon.svg', status: 200, cacheControl: 'no-cache', contentType: 'image/svg+xml' },
        { path: '/checksums.txt', status: 200, cacheControl: 'no-cache' },
        { path: '/missing', status: 404, cacheControl: null },
        { path: '/assets/missing-12345678.js', status: 404, cacheControl: null },
        { path: '/assets/', status: 403, cacheControl: null },
        { path: `/assets/${asset}`, status: 200, cacheControl: longCache },
        { path: `/engines/dotnet/_framework/${framework}`, status: 200, cacheControl: longCache, contentType: 'application/wasm' },
        { path: '/engines/dotnet/_framework/dotnet.js', status: 200, cacheControl: 'no-cache' },
        { path: '/engines/index.json', status: 200, cacheControl: 'no-cache', contentType: 'application/json' },
        { path: '/engines/native/module.json', status: 200, cacheControl: 'no-cache', contentType: 'application/json' },
        { path: `/engines/native/${moduleFolder}/rizin.mjs`, status: 200, cacheControl: longCache, contentType: 'text/javascript' },
        { path: `/engines/native/${moduleFolder}/rizin.wasm`, status: 200, cacheControl: longCache, contentType: 'application/wasm' },
    ];

    return responses.map(response => ({ ...response, contentEncoding: response.status === 200 && hasBrotliCopy(response.path) ? 'br' : null }));
}

// lists each way that the response differs from the expected response
function checkResponse(response: Response, { path, status, cacheControl, contentType, contentEncoding }: ExpectedResponse): string[] {
    const problems: string[] = [];
    if (response.status !== status) {
        problems.push(`${path} has the status ${response.status}, not ${status}`);
    }

    // finds a header that the host sends twice too, because its value then has both values
    const encoding = contentEncoding === undefined ? {} : { 'Content-Encoding': contentEncoding };
    for (const [name, value] of Object.entries({ ...siteHeaders, 'Cache-Control': cacheControl, ...encoding })) {
        const sent = response.headers.get(name);
        if (sent !== value) {
            problems.push(`${path} sends ${name} ${JSON.stringify(sent)}, not ${JSON.stringify(value)}`);
        }
    }

    const sentType = response.headers.get('Content-Type');
    if (contentType && !sentType?.startsWith(contentType)) {
        problems.push(`${path} sends Content-Type ${JSON.stringify(sentType)}, not ${contentType}`);
    }

    return problems;
}

/**
 * Lists each response of the site at the URL that differs from host/htaccess, for a few files of the built site in the
 * folder and for missing files. Also checks that the site's page is the built `index.html`, so a deploy that didn't
 * switch the site shows. Checks too that a missing file and a folder get the built `404.html`, not the host's own page,
 * and that the site's `checksums.txt` lists the built site's files. Only lists brotli in `Accept-Encoding`, because the
 * host's own zstd and gzip would hide whether a brotli copy came.
 */
export async function checkSiteResponses(siteUrl: URL, siteFolder: string): Promise<string[]> {
    const problems: string[] = [];

    for (const expected of listExpectedResponses(siteFolder)) {
        const response = await fetch(new URL(expected.path, siteUrl), { redirect: 'manual', headers: { 'Accept-Encoding': 'br' } });
        const page = expected.path === '/' ? 'index.html' : expected.status >= 400 ? '404.html' : undefined;
        if (expected.path === '/checksums.txt') {
            if ((await response.text()) !== listChecksums(siteFolder)) {
                problems.push("/checksums.txt isn't the site's checksums");
            }
        } else if (!page) {
            await response.body?.cancel();
        } else if ((await response.text()) !== (await Bun.file(`${siteFolder}/${page}`).text())) {
            problems.push(`${expected.path} isn't the built ${page}`);
        }

        problems.push(...checkResponse(response, expected));
    }

    // accepts a site without the balance because the balance only exists on the host
    const balance = await fetch(new URL('/balance.json', siteUrl), { redirect: 'manual' });
    await balance.body?.cancel();
    const isBalanceFound = balance.status !== 404;
    problems.push(...checkResponse(balance, {
        path: '/balance.json',
        status: isBalanceFound ? 200 : 404,
        cacheControl: isBalanceFound ? 'no-cache' : null,
        contentType: isBalanceFound ? 'application/json' : undefined,
    }));

    return problems;
}

if (import.meta.main) {
    const problems = await checkSiteResponses(new URL(Bun.argv[2]), fileURLToPath(new URL('../artifacts/site', import.meta.url)));
    if (problems.length > 0) {
        console.error(problems.join('\n'));
        process.exit(1);
    }
}
