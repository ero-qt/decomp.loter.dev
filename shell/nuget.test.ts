import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { downloadPackage, searchPackages } from './nuget';

const query = '/query?q=serilog&take=20&prerelease=true&semVerLevel=2.0.0';

afterEach(() => mock.restore());

// serves `answer` in place of nuget.org and returns a list that fills with each request's URL
function serveNuGet(answer: (url: URL) => Response): string[] {
    const urls: string[] = [];
    spyOn(globalThis, 'fetch').mockImplementation((async (url: string | URL, options?: RequestInit) => {
        urls.push(String(url));
        options?.signal?.throwIfAborted();

        return answer(new URL(url));
    }) as typeof fetch);

    return urls;
}

test.each([
    ["doesn't answer", () => {
        throw new TypeError('Failed to fetch');
    }],
    ['answers with an error', () => new Response('', { status: 503 })],
])('searchPackages asks the second host when the first one %s and gives the versions newest first', async (_, fail) => {
    const found = {
        id: 'Serilog',
        version: '4.3.0-dev-01',
        description: 'Simple .NET logging.',
        totalDownloads: 3,
        verified: true,
        versions: ['4.1.0', '4.2.0', '4.3.0-dev-01'].map(version => ({ version, downloads: 1 })),
    };
    const urls = serveNuGet(({ host }) => (host.startsWith('azuresearch-usnc') ? fail() : Response.json({ totalHits: 1, data: [found] })));

    const packages = await searchPackages('serilog', new AbortController().signal);

    expect(urls).toEqual([`https://azuresearch-usnc.nuget.org${query}`, `https://azuresearch-ussc.nuget.org${query}`]);
    expect(packages).toEqual([{
        id: 'Serilog',
        version: '4.3.0-dev-01',
        description: 'Simple .NET logging.',
        versions: ['4.3.0-dev-01', '4.2.0', '4.1.0'],
    }]);
});

test('searchPackages asks the second host when the first one takes too long', async () => {
    const urls = serveNuGet(() => Response.json({ data: [] }));
    spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort(new DOMException('', 'TimeoutError')));

    expect(await searchPackages('serilog', new AbortController().signal)).toEqual([]);
    expect(urls).toEqual([`https://azuresearch-usnc.nuget.org${query}`, `https://azuresearch-ussc.nuget.org${query}`]);
});

test("searchPackages doesn't ask the second host after the signal aborts", async () => {
    const controller = new AbortController();
    const urls = serveNuGet(() => {
        controller.abort();
        throw new TypeError('Failed to fetch');
    });

    const failure = await searchPackages('serilog', controller.signal).catch((error: unknown) => error);

    expect(failure).toBe(controller.signal.reason);
    expect(urls).toEqual([`https://azuresearch-usnc.nuget.org${query}`]);
});

test.each([
    ['a page', new Response('<html></html>')],
    ['null', Response.json(null)],
    ['an object without packages', Response.json({ totalHits: 0 })],
    ['a package without an id', Response.json({ data: [{ version: '1.0.0', versions: [] }] })],
    ['a package without versions', Response.json({ data: [{ id: 'Serilog', version: '1.0.0' }] })],
    ['a version that is a number', Response.json({ data: [{ id: 'Serilog', version: '1.0.0', versions: [{ version: 1 }] }] })],
])('searchPackages fails when both hosts answer with %s', async (_, answer) => {
    const urls = serveNuGet(() => answer.clone());

    const failure = await searchPackages('serilog', new AbortController().signal).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(urls).toHaveLength(2);
});

test('searchPackages sends a text with special characters as typed', async () => {
    const urls = serveNuGet(() => Response.json({ data: [] }));

    await searchPackages('c# & owner:a+b', new AbortController().signal);

    expect(new URL(urls[0]).searchParams.get('q')).toBe('c# & owner:a+b');
});

test('downloadPackage asks for the package in lower case without build metadata and gives the file the same name', async () => {
    const urls = serveNuGet(() => new Response('the package'));

    const file = await downloadPackage('Serilog.Sinks.File', '7.0.0-Dev.1+Build.5');

    const name = 'serilog.sinks.file.7.0.0-dev.1.nupkg';
    expect(urls).toEqual([`https://api.nuget.org/v3-flatcontainer/serilog.sinks.file/7.0.0-dev.1/${name}`]);
    expect(file.name).toBe(name);
    expect(await file.text()).toBe('the package');
});

test('downloadPackage fails when the download takes too long', async () => {
    serveNuGet(() => new Response('the package'));
    const timeout = new DOMException('', 'TimeoutError');
    spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort(timeout));

    const failure = await downloadPackage('Serilog', '4.2.0').catch((error: unknown) => error);

    expect(failure).toBe(timeout);
});
