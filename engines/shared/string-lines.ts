/**
 * Finds the lines of a text that start inside a string, for the `stringLines` of a document. Takes the strings in the
 * order of the text.
 */
export function findStringLines(text: string, strings: Iterable<{ start: number; end: number }>): number[] {
    const stringLines: number[] = [];
    let line = 0;
    let lineEnd = text.indexOf('\n');

    for (const { start, end } of strings) {
        while (lineEnd !== -1 && lineEnd < end) {
            line++;
            if (lineEnd >= start) {
                stringLines.push(line);
            }

            lineEnd = text.indexOf('\n', lineEnd + 1);
        }
    }

    return stringLines;
}
