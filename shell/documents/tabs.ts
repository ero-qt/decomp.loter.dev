import type { Tab, Uri } from 'vscode';
import { vscode } from '../start/api';

/** Lists the tabs of all editor groups. */
export function listTabs(): Tab[] {
    return vscode.window.tabGroups.all.flatMap(group => group.tabs);
}

/** Reads the URI of a tab with a text document, or returns `undefined` for another tab like About. */
export function readTabUri(tab: Tab): Uri | undefined {
    return tab.input instanceof vscode.TabInputText ? tab.input.uri : undefined;
}
