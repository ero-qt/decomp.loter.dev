import { formatTarget } from '#contract/document';
import type { Row } from '#contract/rows';
import type { TextDocument, Uri } from 'vscode';
import type { OpenFile, OpenFiles } from '../files/files';
import { vscode } from '../start/api';
import type { SiteEngine } from '../start/engines';
import type { RowDocuments } from './documents';
import { listTabs, readTabUri } from './tabs';

// opens a clicked row's tab empty when the document's read takes longer than this, because a longer wait without a
// tab looks like a click that didn't work
const emptyDocumentDelayMs = 150;
// the time that the workbench gets to show a read's text in a tab that opened empty
const fillLimitMs = 2000;

// finds the document that the workbench has for a URI, which it keeps for a while after the document's tab closes
function findOpenDocument(uri: Uri): TextDocument | undefined {
    return vscode.workspace.textDocuments.find(open => open.uri.toString() === uri.toString());
}

/** Opens a row's document in a tab with the cursor at the row's declaration, after a click or beside the active tab. */
export class DocumentTabs {
    private clickCount = 0;
    private isDoubleClick = false;

    constructor(private readonly openFiles: OpenFiles, private readonly documents: RowDocuments) {
        // watches the page's double-clicks because the Symbols view runs a row's command alike for a click and a
        // double-click, and leaves out the twistie because a double-click there doesn't run the command
        window.addEventListener('dblclick', ({ target }) => {
            const element = target instanceof Element ? target : undefined;
            const isOnRow = Boolean(element?.closest('[role=tree][aria-label=Symbols] [role=treeitem]'));
            this.isDoubleClick = isOnRow && !element?.closest('.monaco-tl-twistie');
        }, { capture: true });
        window.addEventListener('pointerdown', () => this.isDoubleClick = false, { capture: true });
    }

    /**
     * Opens the document that shows a row, in the first view of the file's engine, with the cursor at the row's
     * declaration. The document opens in the preview tab, or in a kept tab after a double-click on the row. The tab
     * opens before a long read of the document ends. The cursor moves once the tab has the read's text, unless
     * another tab is in front by then.
     */
    async show(file: OpenFile, row: Row) {
        const click = ++this.clickCount;
        const preview = !this.isDoubleClick;
        this.isDoubleClick = false;
        const siteEngine = file.siteEngine!;
        const target = formatTarget({ fileId: file.fileId!, key: row.key });
        // shows nothing after a later click or after the file's close because the tab then belongs to the later click
        // or to no document
        const isShown = () => click === this.clickCount && this.openFiles.files.includes(file);

        const uri = await this.documents.findShownUri(siteEngine, target);
        if (!uri) {
            return;
        }

        const document = await this.documents.startRead(uri);
        const { promise: delay, resolve } = Promise.withResolvers<void>();
        const timer = setTimeout(resolve, emptyDocumentDelayMs);
        await Promise.race([document.read.catch(() => undefined), delay]);
        clearTimeout(timer);

        if (isShown()) {
            const open = () => vscode.window.showTextDocument(uri, { preview });
            await (document.isSettled || findOpenDocument(uri) ? open() : this.documents.openEmpty(uri, open));
        }
        // closes the tab of a file that closed while the tab opened, because the file's close only closes the tabs
        // that are open by then
        if (!this.openFiles.files.includes(file)) {
            await vscode.window.tabGroups.close(listTabs().filter(tab => readTabUri(tab)?.toString() === uri.toString()));
        }

        // leaves a tab that closed during the read closed
        const located = await this.documents.locateIn(siteEngine, target, uri);
        if (located && isShown() && listTabs().some(tab => readTabUri(tab)?.toString() === uri.toString())) {
            await this.untilFilled(uri);
        }

        // looks at the active editor first because 2 editor groups can show the document
        const editors = [vscode.window.activeTextEditor, ...vscode.window.visibleTextEditors];
        const editor = editors.find(editor => editor?.document.uri.toString() === uri.toString());
        if (located && isShown() && editor) {
            const selection = new vscode.Range(located.position, located.position);
            // leaves the focus alone because an open menu closes when the focus moves
            await vscode.window.showTextDocument(uri, { viewColumn: editor.viewColumn, preserveFocus: true, selection, preview });
        }
    }

    // waits until the workbench has a text for a document that it opened empty, because a position in the read's text
    // doesn't exist in the empty text, and fires the document's change after `fillLimitMs` because the workbench then
    // lost the change or kept the empty text of a closed tab
    private async untilFilled(uri: Uri) {
        const isFilled = () => Boolean(findOpenDocument(uri)?.getText());
        if (isFilled()) {
            return;
        }

        const { promise, resolve } = Promise.withResolvers<void>();
        const listener = vscode.workspace.onDidChangeTextDocument(() => isFilled() && resolve());
        const timer = setTimeout(() => {
            this.documents.requestText(uri);
            resolve();
        }, fillLimitMs);
        await promise;
        listener.dispose();
        clearTimeout(timer);
    }

    /**
     * Opens the document that shows a row target's row in a view, in another editor group that already has the document
     * or else in the group beside the active group, with the cursor at the row's declaration and the focus in the
     * active group.
     */
    async showBeside(siteEngine: SiteEngine, target: string, viewId: string) {
        const located = await this.documents.locate(siteEngine, target, viewId);
        // shows nothing after the file's close because the tab then belongs to no document
        if (located && this.documents.findDocument(located.uri)) {
            const group = vscode.window.tabGroups.all.find(group => {
                return !group.isActive && group.tabs.some(tab => readTabUri(tab)?.toString() === located.uri.toString());
            });
            const selection = new vscode.Range(located.position, located.position);
            const viewColumn = group?.viewColumn ?? vscode.ViewColumn.Beside;
            await vscode.window.showTextDocument(located.uri, { viewColumn, preserveFocus: true, selection });
        }
    }
}
