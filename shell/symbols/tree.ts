import { compareRows, defaultMemberOrder, findDocumentRow, findRowIndex, type MemberOrder, nameCollator, type Row } from '#contract/rows';
import type { TreeDataProvider } from 'vscode';
import { type OpenFile, type OpenFiles, readErrorText, type ReadListing } from '../files/files';
import { loadMissingFileCommand } from '../files/missing-files';
import { vscode } from '../start/api';
import { drawIcon } from './icons';
import { writeTooltip } from './rows';

/** A row of the Symbols view for an open file, a symbol, a missing file or all missing files. */
export class ViewRow extends vscode.TreeItem {
    /** The open file of a file's row or a symbol's row. */
    file?: OpenFile;
    /** The symbol of a symbol's row. */
    row?: Row;
    /** The row above the row, or `undefined` for a file's row and the missing files' row. */
    above?: ViewRow;
    listBelow?: () => ViewRow[] | Promise<ViewRow[]>;

    constructor(label: string, options: Partial<ViewRow>) {
        super(label, options.listBelow ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        Object.assign(this, options);
    }
}

// parent's index or -1 for the top -> the indexes of the rows below
type RowsBelow = Map<number, number[]>;

// listing's rows -> the rows below each row
const rowsBelowRows = new WeakMap<Row[], RowsBelow>();

let failedListingCount = 0;

function findRowsBelow(rows: Row[]): RowsBelow {
    let rowsBelow = rowsBelowRows.get(rows);
    if (!rowsBelow) {
        // leaves out the rows that the first view hides because a click on a row opens the first view
        const shownIndexes = [...rows.keys()].filter(index => !(rows[index].hiddenViews & 1));
        rowsBelow = Map.groupBy(shownIndexes, index => rows[index].parent);
        rowsBelowRows.set(rows, rowsBelow);
    }

    return rowsBelow;
}

// writes the id of each row below a row because the workbench otherwise finds one of several rows with the same label
// by its place, which changes with the member order
function writeRowIds(rows: Row[], parent: number, above: ViewRow): Map<number, string> {
    const counts = new Map<string, number>();
    const indexes = findRowsBelow(rows).get(parent) ?? [];

    return new Map(indexes.map(index => {
        const { kind, name } = rows[index];
        // quotes the name because a name with a slash could otherwise give the id of a row below another row
        const idStart = `${above.id ?? above.file!.picked.path}/${kind} ${JSON.stringify(name)}`;
        const count = (counts.get(idStart) ?? 0) + 1;
        counts.set(idStart, count);

        return [index, `${idStart}/${count}`];
    }));
}

function createViewRows(file: OpenFile, rows: Row[], order: MemberOrder, parent: number, above: ViewRow): ViewRow[] {
    const rowsBelow = findRowsBelow(rows);
    const ids = writeRowIds(rows, parent, above);
    const compareIndexes = (first: number, second: number) => compareRows(rows[first], rows[second], order, rows[parent]?.kind);

    return [...ids.keys()].sort(compareIndexes).map(index => {
        const row = rows[index];
        const hasDocumentRow = findDocumentRow(rows, index) !== undefined;

        const viewRow: ViewRow = new ViewRow(row.name, {
            id: ids.get(index),
            file,
            row,
            above,
            description: row.detail,
            tooltip: writeTooltip(row),
            iconPath: drawIcon(row.kind, row.flags),
            command: hasDocumentRow ? { command: 'decomp.showRow', title: 'Show', arguments: [file, row] } : undefined,
            // gives a row with a document the context value `document <engine id>` because the row's menu shows the
            // engine's views
            contextValue: hasDocumentRow ? `document ${file.siteEngine!.manifest.id}` : undefined,
            listBelow: rowsBelow.has(index) ? () => createViewRows(file, rows, order, index, viewRow) : undefined,
        });

        return viewRow;
    });
}

function isSameListing(first: ReadListing, second: ReadListing): boolean {
    const isSameRow = (row: Row, index: number) => {
        return (Object.keys(row) as (keyof Row)[]).every(field => row[field] === second.rows[index][field]);
    };

    return first.note === second.note && first.rows.length === second.rows.length && first.rows.every(isSameRow);
}

// creates 1 row for a missing file of several files because the page opens the missing file for all of them, but a row
// for each file that misses a companion because only 1 file gets the picked companion
function createMissingFileRows(files: OpenFile[], above: ViewRow): ViewRow[] {
    const missing = files
        .flatMap(file => file.missingFiles.map(missingFile => ({ file, missingFile })))
        .toSorted((first, second) => nameCollator.compare(first.missingFile.name, second.missingFile.name));
    const groups = Map.groupBy(missing, ({ missingFile }) => (missingFile.isCompanion ? missingFile : missingFile.name));

    return [...groups.values()].map(group => {
        const [{ file, missingFile: { name, reason } }] = group;

        return new ViewRow(name, {
            above,
            description: reason,
            tooltip: `Needed by ${group.map(({ file }) => file.picked.path).join(', ')}`,
            iconPath: new vscode.ThemeIcon('library'),
            command: { command: loadMissingFileCommand, title: 'Load', arguments: [name, file.picked.path] },
        });
    });
}

/**
 * Lists the missing files of all open files below 1 row at the top of the Symbols view, then a row for each open file
 * with the file's symbols below the row.
 */
export class SymbolsTree implements TreeDataProvider<ViewRow> {
    private readonly changed = new vscode.EventEmitter<ViewRow | undefined>();
    // open file -> the file's row
    private readonly fileRows = new WeakMap<OpenFile, ViewRow>();
    // open file -> the text of the file's last listing: the listing's note or why the listing failed
    private readonly listedTexts = new WeakMap<OpenFile, string>();
    // open file -> the listing that the file's row and the rows below it show
    private readonly shownListings = new WeakMap<OpenFile, ReadListing>();
    // has an id because the workbench otherwise finds a row by its label and collapses the row when the count in the
    // label changes
    private readonly missingFilesRow = new ViewRow('', {
        id: 'missing files',
        iconPath: new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground')),
        listBelow: () => [],
    });
    private order = defaultMemberOrder;
    readonly onDidChangeTreeData = this.changed.event;

    constructor(private readonly openFiles: OpenFiles) {
        openFiles.onDidChange(() => {
            this.changed.fire(undefined);
            void openFiles.listUnlisted();
        });
        openFiles.onDidChangeMissingFiles(() => this.changed.fire(undefined));
        openFiles.onDidListAgain(({ file, result }) => {
            if (result.status === 'fulfilled') {
                this.showListing(file, result.value);
            } else {
                this.showFailedListing(file, result.reason);
            }
        });
    }

    /** Sorts the members of every open file's types in another order. */
    sortMembers(order: MemberOrder) {
        this.order = order;
        this.changed.fire(undefined);
    }

    // refreshes the file's row and the rows below it, also while the file's row is collapsed
    private showListing(file: OpenFile, listing: ReadListing) {
        const shown = this.shownListings.get(file);
        if (!shown || !isSameListing(shown, listing)) {
            this.shownListings.set(file, listing);
            this.listedTexts.set(file, listing.note);
            this.refreshFileRow(this.findFileRow(file));
        }
    }

    // refreshes the row in a new task because the workbench can still be registering the rows of the same listing. A
    // refresh in between makes the workbench list them as new rows, which collapses the expanded ones.
    private refreshFileRow(fileRow: ViewRow) {
        setTimeout(() => this.changed.fire(fileRow), 0);
    }

    private showFailedListing(file: OpenFile, error: unknown) {
        this.shownListings.delete(file);
        this.listedTexts.set(file, readErrorText(error, 'The engine crashed while it listed the file.'));
        // gives the file's row a new id because the workbench only lists an expanded row again as a new, collapsed row
        this.findFileRow(file).id = `failed listing ${++failedListingCount}`;
        this.changed.fire(undefined);
    }

    private findFileRow(file: OpenFile): ViewRow {
        let fileRow = this.fileRows.get(file);
        if (!fileRow) {
            fileRow = new ViewRow(file.picked.file.name, {
                file,
                tooltip: file.picked.path,
                contextValue: 'file',
                iconPath: new vscode.ThemeIcon('file-binary'),
                listBelow: file.fileId !== undefined ? () => this.listBelowFile(fileRow!, file) : undefined,
            });
            this.fileRows.set(file, fileRow);
        }
        // takes a failed `provide` call's text here too because the workbench only lists a collapsed file's rows once
        // the row expands
        fileRow.description = file.errorText ?? this.listedTexts.get(file);

        return fileRow;
    }

    private async listBelowFile(fileRow: ViewRow, file: OpenFile): Promise<ViewRow[]> {
        try {
            const listing = await this.openFiles.list(file);
            const { rows, note } = listing;
            this.shownListings.set(file, listing);
            this.listedTexts.set(file, note);
            const description = file.errorText ?? note;
            if ((fileRow.description || '') !== description) {
                fileRow.description = description;
                this.refreshFileRow(fileRow);
            }

            return createViewRows(file, rows, this.order, -1, fileRow);
        } catch (error) {
            this.showFailedListing(file, error);

            return [];
        }
    }

    /**
     * Finds the row of a document's document row by its key, with the rows above it, for the view's reveal, which finds
     * each of them among the listed rows by its id. Returns `undefined` for a document without a row, like the C of
     * a function that the listing leaves out, for a row that the view leaves out and while the selected row is a row of
     * the document, like the member whose click opened the document.
     */
    async findDocumentViewRow(file: OpenFile, key: number, selected?: ViewRow): Promise<ViewRow | undefined> {
        const { rows } = await this.openFiles.list(file);
        const index = findRowIndex(rows, key);
        const selectedIndex = selected?.file === file && selected.row ? findRowIndex(rows, selected.row.key) : -1;
        const isSelected = selectedIndex >= 0 && findDocumentRow(rows, selectedIndex) === index;
        if (index < 0 || (rows[index].hiddenViews & 1) !== 0 || isSelected) {
            return undefined;
        }

        const path: number[] = [];
        for (let current = index; current >= 0; current = rows[current].parent) {
            path.unshift(current);
        }

        return path.reduce((above, current) => {
            const row = rows[current];

            return new ViewRow(row.name, { id: writeRowIds(rows, row.parent, above).get(current), file, row, above });
        }, this.findFileRow(file));
    }

    getTreeItem(viewRow: ViewRow): ViewRow {
        return viewRow;
    }

    getParent(viewRow: ViewRow): ViewRow | undefined {
        return viewRow.above;
    }

    getChildren(viewRow?: ViewRow): ViewRow[] | Promise<ViewRow[]> {
        if (viewRow) {
            return viewRow.listBelow?.() ?? [];
        }

        const files = this.openFiles.files.toSorted((first, second) => {
            return nameCollator.compare(first.picked.file.name, second.picked.file.name);
        });

        const missingFileRows = createMissingFileRows(files, this.missingFilesRow);
        const count = missingFileRows.length;
        this.missingFilesRow.label = `${count} ${count === 1 ? 'file' : 'files'} not loaded`;
        this.missingFilesRow.listBelow = () => missingFileRows;

        return [...(count > 0 ? [this.missingFilesRow] : []), ...files.map(file => this.findFileRow(file))];
    }
}
