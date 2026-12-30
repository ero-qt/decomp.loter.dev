import { formatTarget } from '#contract/document';
import type { Row } from '#contract/rows';
import type { Uri } from 'vscode';
import { parseDocumentPath } from '../documents/document-paths';
import { DocumentTabs } from '../documents/document-tabs';
import { RowDocuments } from '../documents/documents';
import { SymbolFeatures } from '../documents/symbol-features';
import { tokenLegend } from '../documents/tokens';
import { type OpenFile, OpenFiles } from '../files/files';
import { findMissingFileExtensions, loadMissingFileCommand } from '../files/missing-files';
import { isPackage, readPackage } from '../files/nuget-package';
import { NuGetPicker } from '../files/nuget-picker';
import { formatUnopenedText, listenForDrops, type PickedFile, pickFiles } from '../files/picking';
import { SymbolSearch } from '../search/search';
import { SymbolPicker } from '../search/symbol-picker';
import { SymbolsTree, ViewRow } from '../symbols/tree';
import { vscode } from './api';
import { documentScheme, symbolsViewId } from './config';
import { listExtensions } from './engines';
import { addSymbolsWelcome, registerViews } from './registration';
import { configureEngines, followMemberOrder, settingsKey } from './settings';
import { siteEngines } from './site-engines';
import { formatShowBesideCommand } from './view-menus';

const { engines, errorTexts } = await siteEngines;
const openFiles = new OpenFiles(engines);
const documents = new RowDocuments(openFiles);
// runs before the page can open a file so the first file already gets the settings
configureEngines(engines, vscode.workspace, openFiles, documents);

const tabs = new DocumentTabs(openFiles, documents);
const features = new SymbolFeatures(openFiles, documents);
const tree = new SymbolsTree(openFiles);
followMemberOrder(vscode.workspace, order => tree.sortMembers(order));
const view = vscode.window.createTreeView(symbolsViewId, { treeDataProvider: tree, showCollapseAll: true });

// reads the row target from a row, from a document's URI or from the active editor's document because the command gets
// a row from the Symbols view's menu, a URI from a tab's menus and neither from the command palette
function readTarget(engineId: string, source: ViewRow | Uri | undefined = vscode.window.activeTextEditor?.document.uri) {
    if (source instanceof ViewRow) {
        return formatTarget({ fileId: source.file!.fileId!, key: source.row!.key });
    }

    const path = source?.scheme === documentScheme ? parseDocumentPath(source.path) : undefined;

    return path?.engineId === engineId ? formatTarget(path) : undefined;
}

// reads the assemblies of a package's only folder or of the target framework that the user picks, and shows a warning
// for a package that can't be read or that doesn't have assemblies
async function readAssemblies(file: File): Promise<PickedFile[]> {
    const folders = await readPackage(file).catch(() => []);
    const items = folders.map(folder => ({ label: folder.framework || 'lib', folder }));
    const picked = items.length > 1
        ? await vscode.window.showQuickPick(items, { placeHolder: `Select the target framework of ${file.name}` })
        : items[0];

    const assemblies = await picked?.folder.read();
    if (items.length === 0 || assemblies?.length === 0) {
        void vscode.window.showWarningMessage(`No file in '${file.name}' can be opened.`);
    }

    return assemblies ?? [];
}

async function openInEngines(files: PickedFile[]) {
    const unopened = await vscode.window.withProgress({ location: { viewId: symbolsViewId } }, () => openFiles.open(files));
    const warning = formatUnopenedText(files, unopened);
    if (warning) {
        void vscode.window.showWarningMessage(warning);
    }
}

// settles once the user answered the last package's quick pick
let packagesRead: Promise<unknown> = Promise.resolve();

async function open(pickedFiles: PickedFile[]) {
    // only reads a package outside a folder so the user doesn't get a quick pick for each package in a folder
    const { packages = [], files = [] } = Object.groupBy(pickedFiles, ({ file, path }) => {
        return isPackage(file) && !path.includes('/') ? 'packages' : 'files';
    });
    if (files.length > 0) {
        await openInEngines(files);
    }

    for (const { file } of packages) {
        // reads 1 package at a time, also across calls, because a second quick pick would close the first one
        const read = packagesRead.then(() => readAssemblies(file));
        packagesRead = read.catch(() => undefined);
        await openInEngines(await read);
    }
}

// keeps the clicked row until its document's editor is active, because the view's selection is empty after a click
// while the tree lists its rows again
let clickedRow: Pick<ViewRow, 'file' | 'row'> | undefined;

// selects the row of the active editor's document while the Symbols view shows, like the Explorer selects the active
// file, with the focus still in the editor, and skips a listing that fails because the file's row then shows why
vscode.window.onDidChangeActiveTextEditor(async editor => {
    const found = editor && view.visible ? documents.findDocument(editor.document.uri) : undefined;
    const selected = view.selection[0] ?? clickedRow;
    if (editor) {
        clickedRow = undefined;
    }

    const viewRow = found && (await tree.findDocumentViewRow(found.file, found.key, selected).catch(() => undefined));
    if (viewRow && vscode.window.activeTextEditor === editor) {
        await view.reveal(viewRow, { select: true, focus: false });
    }
});

vscode.commands.registerCommand('decomp.openFiles', async () => open(await pickFiles(listExtensions(engines))));
vscode.commands.registerCommand('decomp.openFolder', async () => open(await pickFiles([], 'folder')));
const nugetPicker = new NuGetPicker(open);
vscode.commands.registerCommand('decomp.openNuGetPackage', () => nugetPicker.show());
// takes the open file's path because a command link in a hover only takes JSON arguments
vscode.commands.registerCommand(loadMissingFileCommand, async (name: string, path: string) => {
    const [picked] = await pickFiles(findMissingFileExtensions(name), 'file');
    const file = openFiles.files.find(file => file.picked.path === path);
    if (!picked || !file) {
        return;
    }

    const isLoaded = await vscode.window.withProgress({ location: { viewId: symbolsViewId } }, () => openFiles.load(file, name, picked));
    if (!isLoaded) {
        void vscode.window.showWarningMessage(formatUnopenedText([picked], [picked])!);
    }
});
// closes the selected row when the command doesn't get a row because the Delete key runs the command without arguments
vscode.commands.registerCommand('decomp.close', (viewRow: ViewRow | undefined = view.selection[0]) => {
    return viewRow?.contextValue === 'file' && openFiles.close(viewRow.file);
});
vscode.commands.registerCommand('decomp.showRow', (file: OpenFile, row: Row) => {
    clickedRow = { file, row };

    return tabs.show(file, row);
});
for (const siteEngine of engines) {
    for (const { id } of siteEngine.manifest.views) {
        vscode.commands.registerCommand(formatShowBesideCommand(siteEngine.manifest.id, id), (source?: ViewRow | Uri) => {
            const target = readTarget(siteEngine.manifest.id, source);

            return target && tabs.showBeside(siteEngine, target, id);
        });
    }
}
vscode.workspace.registerTextDocumentContentProvider(documentScheme, documents);
vscode.languages.registerDocumentSemanticTokensProvider({ scheme: documentScheme }, documents, tokenLegend);
vscode.languages.registerHoverProvider({ scheme: documentScheme }, features);
vscode.languages.registerDefinitionProvider({ scheme: documentScheme }, features);
vscode.languages.registerReferenceProvider({ scheme: documentScheme }, features);
vscode.languages.registerDocumentSymbolProvider({ scheme: documentScheme }, features);
vscode.languages.registerWorkspaceSymbolProvider(new SymbolSearch(openFiles, documents));
const symbolPicker = new SymbolPicker(openFiles, documents);
vscode.commands.registerCommand('decomp.findSymbol', () => symbolPicker.show());
vscode.commands.registerCommand('decomp.openSettings', () => {
    return vscode.commands.executeCommand('workbench.action.openSettings', `@id:${settingsKey}.*`);
});
registerViews(engines.map(({ manifest }) => manifest));
listenForDrops(pickedFiles => void open(pickedFiles));
addSymbolsWelcome(errorTexts);
