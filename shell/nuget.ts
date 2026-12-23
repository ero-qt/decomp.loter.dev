/** A package that nuget.org found for a search. */
export interface FoundPackage {
    id: string;
    version: string;
    description: string;
    /** The package's versions, newest first. */
    versions: string[];
}

/** The parts of nuget.org's search response that the site reads, with each package's versions oldest first. */
interface SearchResponse {
    data: { id: unknown; version: unknown; description: unknown; versions: { version: unknown }[] }[];
}

// both hosts run the same service
const searchHosts = ['azuresearch-usnc.nuget.org', 'azuresearch-ussc.nuget.org'];
const searchTimeoutMs = 10000;
// long enough for a big package on a slow connection, because the time runs until the whole file is there
const downloadTimeoutMs = 300000;

async function request(url: string, signal: AbortSignal): Promise<Response> {
    const response = await fetch(url, { signal });
    if (!response.ok) {
        throw new Error(`${url} failed with the status ${response.status}.`);
    }

    return response;
}

function checkText(value: unknown): string {
    if (typeof value !== 'string') {
        throw new TypeError("nuget.org's search response has an unknown shape.");
    }

    return value;
}

/**
 * Finds the packages on nuget.org for a text, in nuget.org's order. Tries the second search host when the first host
 * fails or takes too long. Throws when both hosts fail or when the signal aborts.
 */
export async function searchPackages(text: string, signal: AbortSignal): Promise<FoundPackage[]> {
    const query = new URLSearchParams({ q: text, take: '20', prerelease: 'true', semVerLevel: '2.0.0' });
    let failure: unknown;
    for (const host of searchHosts) {
        try {
            const response = await request(`https://${host}/query?${query}`, AbortSignal.any([signal, AbortSignal.timeout(searchTimeoutMs)]));
            const { data } = (await response.json()) as SearchResponse;

            return data.map(({ id, version, description, versions }) => ({
                id: checkText(id),
                version: checkText(version),
                description: checkText(description ?? ''),
                versions: versions.map(({ version }) => checkText(version)).reverse(),
            }));
        } catch (error) {
            signal.throwIfAborted();
            failure = error;
        }
    }

    throw failure;
}

/** Downloads a version of a package from nuget.org as a file with the name that nuget.org gives it. */
export async function downloadPackage(id: string, version: string): Promise<File> {
    // nuget.org's paths are in lower case and leave out a version's build metadata, like `+5` in `1.0.0+5`
    const lowerId = id.toLowerCase();
    const [lowerVersion] = version.toLowerCase().split('+');
    const name = `${lowerId}.${lowerVersion}.nupkg`;
    const url = `https://api.nuget.org/v3-flatcontainer/${lowerId}/${lowerVersion}/${name}`;
    const response = await request(url, AbortSignal.timeout(downloadTimeoutMs));

    return new File([await response.blob()], name);
}
