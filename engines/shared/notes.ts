const listFormat = new Intl.ListFormat('en');

/**
 * Writes the note of the parts that an engine leaves out of a file's rows, like `1 class and 2 nested JARs not shown`,
 * from the count of each kind of part with its words for 1 and for more. Returns an empty text when every count is 0.
 */
export function writeNotShown(...counts: [count: number, one: string, many: string][]): string {
    const parts = counts.filter(([count]) => count > 0).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`);

    return parts.length > 0 ? `${listFormat.format(parts)} not shown` : '';
}
