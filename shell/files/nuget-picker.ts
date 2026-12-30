import type { QuickPickItem } from 'vscode';
import { escapeIcons } from '../search/search';
import { vscode } from '../start/api';
import { symbolsViewId } from '../start/config';
import { downloadPackage, type FoundPackage, searchPackages } from './nuget';
import type { PickedFile } from './picking';

// the time without a key before a search starts, so the typing doesn't send a request for each key
const searchDelayMs = 250;

/** A package in the picker, with the versions in the order of the version pick. */
interface PackageItem extends QuickPickItem {
    id: string;
    versions: string[];
}

function writeItem({ id, version, description, versions }: FoundPackage): PackageItem {
    // checks for the `-` of a prerelease before the build metadata, because the build metadata can have a `-` too
    const stable = versions.find(listed => !listed.split('+')[0].includes('-'));
    const preferred = stable ?? version;

    return {
        label: escapeIcons(id),
        description: escapeIcons(preferred),
        detail: escapeIcons(description.trim().split(/[\r\n]/)[0]),
        // shows every item because the picker would else hide the items whose name doesn't have the text
        alwaysShow: true,
        id,
        versions: [preferred, ...versions.filter(other => other !== preferred)],
    };
}

/**
 * Shows a picker that finds packages on nuget.org, then a picker with the picked package's versions, the newest stable
 * version first. Downloads the picked version and opens it with `open`.
 */
export class NuGetPicker {
    constructor(private readonly open: (files: PickedFile[]) => Promise<void>) {}

    show() {
        const picker = vscode.window.createQuickPick<PackageItem>();
        let search = new AbortController();

        picker.placeholder = 'Search packages on nuget.org';
        // keeps the items in nuget.org's order, which the picker would else sort by their names. The API's types leave
        // the property out
        (picker as unknown as { sortByLabel: boolean }).sortByLabel = false;
        picker.onDidChangeValue(async value => {
            search.abort();
            search = new AbortController();
            const { signal } = search;
            const text = value.trim();
            picker.busy = text !== '';
            if (text === '') {
                picker.items = [];

                return;
            }

            await new Promise(resolve => setTimeout(resolve, searchDelayMs));
            if (signal.aborted) {
                return;
            }

            const found = await searchPackages(text, signal).catch(() => undefined);
            if (signal.aborted) {
                return;
            }

            picker.items = found?.map(writeItem) ?? [];
            picker.busy = false;
            if (!found) {
                void vscode.window.showWarningMessage("nuget.org doesn't answer.");
            }
        });
        picker.onDidAccept(() => {
            const [item] = picker.selectedItems;
            if (item) {
                picker.hide();
                void this.pickVersion(item);
            }
        });
        picker.onDidHide(() => {
            search.abort();
            picker.dispose();
        });
        picker.show();
    }

    private async pickVersion({ id, versions }: PackageItem) {
        const version = await vscode.window.showQuickPick(versions, { placeHolder: `Select the version of ${id}` });
        if (version === undefined) {
            return;
        }

        const file = await vscode.window.withProgress(
            { location: { viewId: symbolsViewId } },
            () => downloadPackage(id, version).catch(() => undefined),
        );
        if (file) {
            await this.open([{ path: file.name, file }]);
        } else {
            void vscode.window.showWarningMessage(`${id} ${version} can't be downloaded from nuget.org.`);
        }
    }
}
