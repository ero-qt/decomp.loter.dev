import { formatTarget } from '#contract/document';
import { EngineError } from '#contract/reply';
import { findDocumentRow, findRowIndex, type Row } from '#contract/rows';
import type { QuickPickItem } from 'vscode';
import type { RowDocuments } from '../documents/documents';
import type { OpenFile, OpenFiles } from '../files/files';
import { vscode } from '../start/api';
import { symbolKinds } from '../symbols/rows';
import { listNames } from './candidates';
import { type ScoredMatch, scoreMatches, sortMatches } from './matches';
import { isBlank, isInPlace, matchesRow, parseQuery, type SymbolQuery } from './query';
import { type Candidate, escapeIcons, listStrings, locateCandidate } from './search';

const maxResults = 500;
// the rows that a search checks before it gives the page a turn, so a file of a million rows doesn't block the typing
const rowsPerTurn = 20000;
const placeholder = 'Search symbols by name, with kind:method, is:public or in:file to filter. Start with " to search strings.';

/** A result of the picker, with the row or string that it opens. */
interface ResultItem extends QuickPickItem {
    candidate: Candidate;
}

/** An open file that the picker searches, with the matches of the file's last search. */
interface SearchedFile {
    file: OpenFile;
    matches: ScoredMatch<Candidate>[];
    /** Whether the file's search still runs or the file's listing was partial. */
    isBusy: boolean;
    /** The count of the file's searches for the query, because only the last one's matches show up. */
    searchCount: number;
}

// compares the targets because 2 listings of a file have the same row at different indexes
function isSameTarget(first: Candidate, second: Candidate): boolean {
    const isSameRow = first.file === second.file && first.rows[first.index]?.key === second.rows[second.index]?.key;

    return isSameRow && first.string?.text === second.string?.text;
}

// keeps the best results of a file after each part, so a short text doesn't keep a million matches
function keepBest(matches: ScoredMatch<Candidate>[]): ScoredMatch<Candidate>[] {
    return matches.length > maxResults ? sortMatches(matches).slice(0, maxResults) : matches;
}

// writes a kind's icon like the workbench's symbol icons, `symbol-enum-member` for the kind `EnumMember`
function findIcon({ rows, index, string }: Candidate): string {
    const name = string ? 'String' : symbolKinds[rows[index].kind];

    return `symbol-${name.replace(/(?<!^)[A-Z]/g, '-$&').toLowerCase()}`;
}

function writeItem(candidate: Candidate): ResultItem {
    const { file, rows, index, text, string } = candidate;
    const row: Row | undefined = rows[index];
    const container = string ? (row?.name ?? 'no known user') : (rows[row.parent]?.name ?? '');
    const description = [escapeIcons(container), file.picked.path].filter(Boolean).join(' • ');

    // shows every item because the picker would else hide the items whose name doesn't have the whole query, filters
    // included
    const iconPath = new vscode.ThemeIcon(findIcon(candidate));

    return { label: string ? text : escapeIcons(text), description, iconPath, alwaysShow: true, candidate };
}

/**
 * Shows a picker that finds the open files' symbols by name and the strings of their code by text, with the filters of
 * `parseQuery`, and opens the picked result's document at the symbol or the string. Shows each file's results once the
 * file is searched, so a slow file doesn't hold back the others. Searches again after each new listing of a file whose
 * listing was partial.
 */
export class SymbolPicker {
    constructor(private readonly openFiles: OpenFiles, private readonly documents: RowDocuments) {}

    show() {
        const picker = vscode.window.createQuickPick<ResultItem>();
        let query = parseQuery('');
        let searchedFiles: SearchedFile[] = [];

        picker.placeholder = placeholder;
        // keeps the items in the order of their scores, which the picker would else sort by their names. The API's
        // types leave the property out
        (picker as unknown as { sortByLabel: boolean }).sortByLabel = false;

        const showResults = () => {
            // keeps the result active that the user moved to, but not the first result, because the workbench makes the
            // first result active after each key press
            const moved = picker.activeItems.find(item => item !== picker.items[0]);
            picker.items = sortMatches(searchedFiles.flatMap(({ matches }) => matches)).slice(0, maxResults).map(({ item }) => writeItem(item));
            const kept = moved && picker.items.find(({ candidate }) => isSameTarget(candidate, moved.candidate));
            picker.activeItems = kept ? [kept] : picker.items.slice(0, 1);
            picker.busy = searchedFiles.some(({ isBusy }) => isBusy);
        };
        const search = async (searched: SearchedFile) => {
            const count = ++searched.searchCount;
            const isStale = () => count !== searched.searchCount || !searchedFiles.includes(searched);
            searched.isBusy = true;

            const { matches, isPartial } = await this.searchFile(searched.file, query, isStale);
            if (!isStale()) {
                Object.assign(searched, { matches, isBusy: isPartial });
                showResults();
            }
        };

        picker.onDidChangeValue(value => {
            query = parseQuery(value);
            const files = isBlank(query) ? [] : this.openFiles.files.filter(file => file.fileId !== undefined);
            searchedFiles = files.map(file => ({ file, matches: [], isBusy: true, searchCount: 0 }));
            picker.busy = files.length > 0;
            if (files.length === 0) {
                picker.items = [];
            }

            for (const searched of searchedFiles) {
                void search(searched);
            }
        });
        const listAgainListener = this.openFiles.onDidListAgain(({ file }) => {
            // also searches the strings of the engine's other files again because their user can be in the file
            const isAffected = (other: OpenFile) => other === file || (query.isStrings && other.siteEngine === file.siteEngine);
            for (const searched of searchedFiles.filter(searched => isAffected(searched.file))) {
                void search(searched);
            }
        });
        const changeListener = this.openFiles.onDidChange(() => {
            // leaves out a closed file because a partial listing of the file would keep the picker busy
            const { files } = this.openFiles;
            searchedFiles = searchedFiles.filter(({ file }) => files.includes(file));
            showResults();
        });
        picker.onDidAccept(() => {
            const [item] = picker.selectedItems;
            if (item) {
                picker.hide();
                void this.open(item.candidate);
            }
        });
        picker.onDidHide(() => {
            searchedFiles = [];
            listAgainListener.dispose();
            changeListener.dispose();
            picker.dispose();
        });
        picker.show();
    }

    // leaves out the names of a file whose listing fails because the Symbols view shows the failure on the file's row
    private async searchFile(file: OpenFile, query: SymbolQuery, isStale: () => boolean) {
        // also lists the file for a query for strings because a partial listing's strings can be incomplete
        const { rows, isPartial = false } = await this.openFiles.list(file).catch(() => ({ rows: [], isPartial: false }));
        const matches = await (query.isStrings ? this.searchStrings(file, query) : this.searchNames(file, rows, query, isStale));

        return { matches, isPartial };
    }

    private async searchNames(file: OpenFile, rows: Row[], query: SymbolQuery, isStale: () => boolean): Promise<ScoredMatch<Candidate>[]> {
        const names = listNames(rows);
        const engineId = file.siteEngine!.manifest.id;
        let matches: ScoredMatch<Candidate>[] = [];

        for (let start = 0; start < names.length && !isStale(); start += rowsPerTurn) {
            if (start > 0) {
                await new Promise(resolve => setTimeout(resolve));
            }

            const filtered = names
                .slice(start, start + rowsPerTurn)
                .filter(({ index }) => matchesRow(query, rows, index) && isInPlace(query, file.picked.path, engineId, rows, index))
                .map(({ index, text }) => ({ file, rows, index, text }));
            const scored = query.text === '' ? filtered.map(item => ({ item, score: 0 })) : scoreMatches(filtered, query.text);
            matches = keepBest([...matches, ...scored]);
        }

        return matches;
    }

    // finds the row of each matching string's user, which can be in another file of the engine, and keeps a string
    // without a known user, like the strings of a game's metadata
    private async searchStrings(file: OpenFile, query: SymbolQuery): Promise<ScoredMatch<Candidate>[]> {
        const matches: ScoredMatch<Candidate>[] = [];
        let strings: ReturnType<typeof listStrings> = [];
        try {
            strings = listStrings(await this.openFiles.listStrings(file));
        } catch (error) {
            // leaves out the strings of a file whose engine refuses to list them, and logs any other error
            if (!(error instanceof EngineError)) {
                console.error(error);
            }
        }

        for (const { item, score } of sortMatches(scoreMatches(strings, `"${query.text}`))) {
            const { string, user, text } = item;
            const userFile = user && 'fileId' in user ? this.findEngineFile(file, user.fileId) : undefined;
            const rows = userFile ? await this.openFiles.list(userFile).then(listing => listing.rows, () => []) : [];
            const index = user && 'fileId' in user ? findRowIndex(rows, user.key) : -1;
            const isOpenable = string.user === null || (index >= 0 && findDocumentRow(rows, index) !== undefined);
            const found = { file: userFile ?? file, rows, index, text, string };
            if (isOpenable && isInPlace(query, found.file.picked.path, file.siteEngine!.manifest.id, rows, index)) {
                matches.push({ item: found, score });
            }
            if (matches.length === maxResults) {
                break;
            }
        }

        return matches;
    }

    private findEngineFile(file: OpenFile, fileId: number): OpenFile | undefined {
        return this.openFiles.files.find(other => other.siteEngine === file.siteEngine && other.fileId === fileId);
    }

    private async open({ file, rows, index, string }: Candidate) {
        if (index < 0) {
            void vscode.window.showInformationMessage(`${file.picked.path} has this string, but its engine doesn't know the code that uses it.`);

            return;
        }

        const target = formatTarget({ fileId: file.fileId!, key: rows[index].key });
        const located = await locateCandidate(this.documents, file, target, string?.text);
        if (located) {
            await vscode.window.showTextDocument(located.uri, { selection: new vscode.Range(located.position, located.position) });
        }
    }
}
