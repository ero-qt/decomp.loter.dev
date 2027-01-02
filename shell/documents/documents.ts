import { formatTarget, parseTarget } from '#contract/document';
import type { View } from '#contract/manifest';
import { CanceledError } from '#contract/reply';
import { findDocumentRow, findRowIndex, type Row } from '#contract/rows';
import { kinds } from '#contract/symbols';
import type {
    CancellationToken,
    DocumentSemanticTokensProvider,
    Position,
    Range,
    TextDocument,
    TextDocumentContentProvider,
    TextEditor,
    Uri,
} from 'vscode';
import { type OpenFile, type OpenFiles, type ReadDocument, readErrorText } from '../files/files';
import { vscode } from '../start/api';
import { documentScheme } from '../start/config';
import type { SiteEngine } from '../start/engines';
import { formatDocumentPath, nameDocument, parseDocumentPath } from './document-paths';
import { type DocumentRead, DocumentReads, readAgainDelayMs } from './document-reads';
import { readIndent } from './indentation';
import { createPositionFinder } from './lines';
import { listTabs, readTabUri } from './tabs';
import { findDeclarations, readTokenModifiers } from './tokens';

/** The time that the workbench gets to show a read's text in a document that it has open. */
export const fillLimitMs = 2000;

/** Finds the document that the workbench has for a URI, which it keeps for a while after the document's tab closes. */
export function findOpenDocument(uri: Uri): TextDocument | undefined {
    return vscode.workspace.textDocuments.find(open => open.uri.toString() === uri.toString());
}

// falls back to the first view for a row that every view hides
function pickView(views: View[], { hiddenViews }: Row, viewId?: string): View {
    const shows = (index: number) => (hiddenViews & (1 << index)) === 0;

    return views.find((view, index) => view.id === viewId && shows(index)) ?? views.find((_, index) => shows(index)) ?? views[0];
}

/**
 * Serves each row's document to the workbench as a read-only document, colors the document with the engine's tokens and
 * closes a file's tabs after the file closes.
 */
export class RowDocuments implements TextDocumentContentProvider, DocumentSemanticTokensProvider {
    private readonly changedDocument = new vscode.EventEmitter<Uri>();
    private readonly reads = new DocumentReads(this.changedDocument, async (uri, signal) => {
        const found = this.findDocument(uri);
        if (!found) {
            throw new Error(`the page doesn't have an open file for '${uri.path}'`);
        }

        return this.openFiles.read(found.file, found.key, found.viewId, signal);
    }, uri => this.readSettingsIndent(uri));
    private readonly changedTokens = new vscode.EventEmitter<void>();
    // the URIs of the documents that open empty while their reads run
    private readonly emptyOpens = new Set<string>();
    readonly onDidChange = this.changedDocument.event;
    readonly onDidChangeSemanticTokens = this.changedTokens.event;

    constructor(private readonly openFiles: OpenFiles) {
        openFiles.onDidChange(file => this.dropDocuments(file));
        openFiles.onDidListAgain(({ file, result }) => {
            if (result.status === 'fulfilled' && !result.value.isPartial) {
                // reads the documents again because they don't have links to the listing's new rows yet
                this.readFilesAgain([file]);
            }
        });
        vscode.workspace.onDidCloseTextDocument(({ uri, isClosed }) => {
            // leaves out a document that stays open because the workbench also fires the event for a change of the
            // document's language
            if (isClosed) {
                this.reads.forget(uri.toString(), true);
                this.reads.dropIndent(uri);
            }
        });
        vscode.window.tabGroups.onDidChangeTabs(({ closed }) => {
            const shownUris = new Set(listTabs().map(tab => readTabUri(tab)?.toString()));
            for (const uri of closed.map(readTabUri)) {
                if (uri && !shownUris.has(uri.toString())) {
                    this.reads.forget(uri.toString(), true);
                }
            }
        });
        vscode.window.onDidChangeVisibleTextEditors(editors => this.followIndents(editors));
        vscode.window.onDidChangeTextEditorOptions(({ textEditor }) => this.followIndents([textEditor]));
        vscode.workspace.onDidChangeConfiguration(event => {
            // leaves out the shown documents because their editors' options change too
            const shownUris = new Set(vscode.window.visibleTextEditors.map(({ document }) => document.uri.toString()));
            // leaves out a document whose own settings stay, like after a change for another language, because the
            // workbench then keeps the pick in the indentation menu
            this.reads.applySettingsIndent(uri => !shownUris.has(uri.toString()) && ['insertSpaces', 'indentSize', 'tabSize'].some(name => {
                return event.affectsConfiguration(`editor.${name}`, this.scopeSettings(uri));
            }));
        });
    }

    // scopes the settings to the document's language because a user can give a language its own indentation
    private scopeSettings(uri: Uri): { uri: Uri; languageId: string } {
        return { uri, languageId: this.findLanguage(uri) ?? '' };
    }

    private readSettingsIndent(uri: Uri): string {
        return readIndent(vscode.workspace.getConfiguration('editor', this.scopeSettings(uri)));
    }

    /** Finds the indent of a document's text, without reading the document. */
    findIndent(uri: Uri): string {
        return this.reads.findIndent(uri);
    }

    private followIndents(editors: readonly TextEditor[]) {
        for (const { document, options } of editors.filter(editor => editor.document.uri.scheme === documentScheme)) {
            this.reads.changeIndent(document.uri, readIndent(options));
        }
    }

    /** Finds the open file, the view's id and the document row's key of a document, or `undefined` without an open file. */
    findDocument(uri: Uri): { file: OpenFile; viewId: string; key: number } | undefined {
        const path = parseDocumentPath(uri.path);
        const file = this.openFiles.files.find(file => {
            return file.siteEngine?.manifest.id === path?.engineId && file.fileId === path?.fileId;
        });

        return file && path && { file, viewId: path.viewId, key: path.key };
    }

    /** Finds the language of a document's view, or `undefined` for a document without an open file. */
    findLanguage(uri: Uri): string | undefined {
        const found = this.findDocument(uri);
        if (!found) {
            return undefined;
        }

        const { views, unlistedView } = found.file.siteEngine!.manifest;

        return (views.find(view => view.id === found.viewId) ?? unlistedView)?.language;
    }

    /**
     * Reads a document with the document's open file, view id and document row's key until the signal aborts, or
     * returns `undefined` for a document without an open file or with a failed read, whose error goes to
     * `handleFailure`. The read stays until the document closes or the file changes, or until the end of
     * `searchDocuments` for a document without a tab.
     */
    async readOpenDocument(
        uri: Uri,
        handleFailure: (error: unknown) => void = () => undefined,
        signal?: AbortSignal,
    ): Promise<{ file: OpenFile; viewId: string; key: number; read: ReadDocument } | undefined> {
        const found = this.findDocument(uri);
        const read = found && (await this.reads.wait(uri, signal).catch(handleFailure));

        return found && read ? { ...found, read } : undefined;
    }

    /** Starts reading a document, again after a failed read, or returns the read that still runs. */
    async startRead(uri: Uri): Promise<DocumentRead> {
        // leaves a read that still runs alone because the refresh would wait for it, like after a click on another row
        // of the same document
        if (!this.reads.isRunning(uri)) {
            await this.reads.refresh(uri);
        }

        return this.reads.start(uri);
    }

    /** Runs `open`, during which the workbench gets an empty text for the document while the document's read runs. */
    async openEmpty(uri: Uri, open: () => Thenable<unknown>) {
        this.emptyOpens.add(uri.toString());
        try {
            await open();
        } finally {
            this.emptyOpens.delete(uri.toString());
        }
    }

    /** Makes the workbench ask for a document's text again. */
    requestText(uri: Uri) {
        this.changedDocument.fire(uri);
    }

    // drops the closed files' documents and refreshes the documents of the changed file and of a linked engine's files
    // because a provided file, another open file or a changed setting can change the documents
    private dropDocuments(changed: OpenFile) {
        const { siteEngine } = changed;
        const closedFileTabs = listTabs().filter(tab => {
            const uri = readTabUri(tab);

            return uri?.scheme === documentScheme && !this.findDocument(uri);
        });
        void vscode.window.tabGroups.close(closedFileTabs);
        for (const key of this.reads.uris) {
            const uri = vscode.Uri.parse(key);
            const found = this.findDocument(uri);
            if (!found) {
                this.reads.forget(key);
            } else if (found.file === changed || (siteEngine?.manifest.hasLinkedFiles && found.file.siteEngine === siteEngine)) {
                this.readAgain(uri);
            }
        }

        this.changedTokens.fire();
    }

    /** Reads the open documents of the files again and keeps the files' listings and strings. */
    readFilesAgain(files: OpenFile[]) {
        for (const uri of this.reads.uris.map(key => vscode.Uri.parse(key))) {
            const found = this.findDocument(uri);
            if (found && files.includes(found.file)) {
                this.readAgain(uri);
            }
        }

        this.changedTokens.fire();
    }

    private readAgain(uri: Uri) {
        this.reads.forget(uri.toString());
        this.changedDocument.fire(uri);
    }

    // returns an empty text for a document in `emptyOpens` while its read runs, so its tab opens at once, and fires a
    // change for the text after the read
    // reads the document again after a canceled read because the workbench would show an empty text until the next read
    async provideTextDocumentContent(uri: Uri): Promise<string> {
        this.reads.keepIndent(uri);
        for (;;) {
            const document = this.reads.start(uri);
            if (this.emptyOpens.delete(uri.toString()) && !document.isSettled) {
                this.fillLater(uri, document);

                return '';
            }

            try {
                return (await this.reads.readIndented(uri, document)).text;
            } catch (error) {
                if (!(error instanceof CanceledError)) {
                    return readErrorText(error, 'The engine crashed while it wrote the document.');
                }
                if (document.isClosed) {
                    return '';
                }
            }
        }
    }

    // fires a document's change once its read ended, and not before `readAgainDelayMs` because the workbench drops a
    // change of a document that it still opens
    private fillLater(uri: Uri, document: DocumentRead) {
        const opened = new Promise(resolve => setTimeout(resolve, readAgainDelayMs));
        void Promise.allSettled([document.read, opened]).then(() => {
            if (!document.isClosed) {
                this.changedDocument.fire(uri);
            }
        });
    }

    // fires a change of the tokens after a drop cancels the read of a document that's still open, because the workbench
    // keeps the empty tokens until the next change
    // doesn't return tokens for a failed document because the document's text already shows the error
    // cancels the request while the workbench still has the text of the read before, like a partial document's earlier
    // part, because the read's tokens only fit its own text and the workbench requests the tokens again with that text
    async provideDocumentSemanticTokens(document: TextDocument) {
        const builder = new vscode.SemanticTokensBuilder();
        const documentRead = this.reads.start(document.uri);
        const { text, tokens } = await this.reads.readIndented(document.uri, documentRead).catch((error: unknown) => {
            if (error instanceof CanceledError && !documentRead.isClosed) {
                this.changedTokens.fire();
            }

            return { text: undefined, tokens: [] };
        });
        if (text !== undefined && text !== document.getText()) {
            throw new vscode.CancellationError();
        }

        // leaves out empty tokens, like the declaration of a script, because the workbench logs a warning for them
        for (const { start, length, kind, flags } of tokens.filter(token => token.length > 0)) {
            const { line, character } = document.positionAt(start);
            builder.push(line, character, length, kinds.indexOf(kind), readTokenModifiers(flags));
        }

        return builder.build();
    }

    private async findTargetRow(siteEngine: SiteEngine, target: string): Promise<{ fileId: number; rows: Row[]; index: number } | undefined> {
        const parsed = parseTarget(target);
        if (!('fileId' in parsed)) {
            return undefined;
        }

        const file = this.openFiles.files.find(file => file.siteEngine === siteEngine && file.fileId === parsed.fileId);
        if (!file) {
            return undefined;
        }

        const { rows } = await this.openFiles.list(file);

        return { fileId: parsed.fileId, rows, index: findRowIndex(rows, parsed.key) };
    }

    /**
     * Finds the URI of the document that shows a row target's row. The document is in the view with the id, or in the
     * engine's first view that doesn't hide the document row when the engine doesn't have a view with the id or the
     * view hides the document row.
     */
    async findDocumentUri(siteEngine: SiteEngine, target: string, viewId?: string): Promise<Uri | undefined> {
        const found = await this.findTargetRow(siteEngine, target);
        const documentRow = found && found.rows[findDocumentRow(found.rows, found.index) ?? -1];
        if (!found || !documentRow) {
            return undefined;
        }

        const { id: engineId, views, showsParentOnTabs = false } = siteEngine.manifest;
        const view = pickView(views, documentRow, viewId);
        const parts = { engineId, viewId: view.id, fileId: found.fileId, key: documentRow.key };
        const name = nameDocument(found.rows, documentRow, showsParentOnTabs);
        const path = formatDocumentPath(parts, name, view.extension);

        return vscode.Uri.from({ scheme: documentScheme, path });
    }

    /**
     * Finds the URI of the document of a target without a row, like a function that only a call names, with the name
     * of the document, in the engine's view for such documents or else in its first view. Returns `undefined` for a
     * target with a row.
     */
    async findUnlistedUri(siteEngine: SiteEngine, target: string, name: string): Promise<Uri | undefined> {
        const parsed = parseTarget(target);
        const found = await this.findTargetRow(siteEngine, target);
        if (!('fileId' in parsed) || !found || found.index >= 0) {
            return undefined;
        }

        const view = siteEngine.manifest.unlistedView ?? siteEngine.manifest.views[0];
        const parts = { engineId: siteEngine.manifest.id, viewId: view.id, fileId: parsed.fileId, key: parsed.key };

        return vscode.Uri.from({ scheme: documentScheme, path: formatDocumentPath(parts, name, view.extension) });
    }

    /**
     * Reads a document like `readOpenDocument` after dropping a failed read, because the engine's next read can
     * succeed.
     */
    async readAgainIfFailed(uri: Uri, handleFailure?: (error: unknown) => void, signal?: AbortSignal) {
        await this.reads.refresh(uri);

        return this.readOpenDocument(uri, handleFailure, signal);
    }

    /**
     * Finds the document that shows a row target's row like `findDocumentUri`, the position of the row's declaration
     * and the declaration's range. The document is in the engine's first view that doesn't hide the row when the view
     * with the id hides the row. A row that the document doesn't declare, like an accessor that C# writes as a keyword,
     * has the declaration of the nearest row above it.
     */
    async locate(siteEngine: SiteEngine, target: string, viewId?: string): Promise<{ uri: Uri; position: Position; range: Range } | undefined> {
        const uri = await this.findShownUri(siteEngine, target, viewId);
        if (uri) {
            await this.reads.refresh(uri);
        }

        return uri && this.locateIn(siteEngine, target, uri);
    }

    /** Finds the URI of the document that `locate` finds a row target's row in, without reading the document. */
    async findShownUri(siteEngine: SiteEngine, target: string, viewId?: string): Promise<Uri | undefined> {
        const found = await this.findTargetRow(siteEngine, target);
        const row = found?.rows[found.index];

        return row && this.findDocumentUri(siteEngine, target, pickView(siteEngine.manifest.views, row, viewId).id);
    }

    // waits until a document with an earlier text, like a closed tab's text with another indentation, has the read's
    // text, because the workbench would otherwise move a cursor in the earlier text to another column
    private async untilTextChanged(uri: Uri, text: string) {
        // leaves out a document that opened empty because its tab waits for the text
        const isCurrent = () => [undefined, '', text].includes(findOpenDocument(uri)?.getText());
        if (isCurrent()) {
            return;
        }

        const { promise, resolve } = Promise.withResolvers<void>();
        const listener = vscode.workspace.onDidChangeTextDocument(() => isCurrent() && resolve());
        const timer = setTimeout(resolve, fillLimitMs);
        await promise;
        listener.dispose();
        clearTimeout(timer);
    }

    /** Finds a row target's row like `locate` in the document with the URI, without reading a failed document again. */
    async locateIn(siteEngine: SiteEngine, target: string, uri: Uri): Promise<{ uri: Uri; position: Position; range: Range } | undefined> {
        const found = await this.findTargetRow(siteEngine, target);
        const row = found?.rows[found.index];
        if (!found || !row) {
            return undefined;
        }

        const document = await this.reads.wait(uri).catch(() => undefined);
        if (document) {
            await this.untilTextChanged(uri, document.text);
        }

        const declarations = findDeclarations(document?.tokens ?? []);
        let declaration = declarations.get(target);
        for (let above = row.parent; !declaration && above >= 0; above = found.rows[above].parent) {
            declaration = declarations.get(formatTarget({ fileId: found.fileId, key: found.rows[above].key }));
        }

        const { line, character } = createPositionFinder(document?.text ?? '')(declaration?.start ?? 0);
        const position = new vscode.Position(line, character);

        return { uri, position, range: new vscode.Range(position, position.translate(0, declaration?.length ?? 0)) };
    }

    /**
     * Runs a search through documents and then drops the reads that the search added for documents without a tab, also
     * at once when the workbench cancels the search, which cancels the reads that still run.
     */
    async searchDocuments<Result>(search: () => Promise<Result>, cancellation: CancellationToken): Promise<Result> {
        const keptUris = new Set(this.reads.uris);
        const dropAddedReads = () => {
            const shownUris = new Set(listTabs().map(tab => readTabUri(tab)?.toString()));
            for (const uri of this.reads.uris) {
                if (!keptUris.has(uri) && !shownUris.has(uri)) {
                    this.reads.forget(uri);
                }
            }
        };
        const listener = cancellation.onCancellationRequested(dropAddedReads);
        try {
            return await search();
        } finally {
            listener.dispose();
            dropAddedReads();
        }
    }
}
