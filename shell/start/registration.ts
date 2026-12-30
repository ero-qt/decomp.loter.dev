/// <reference types="vite/client" />
import type { Manifest } from '#contract/manifest';
import { ExtensionHostKind, type IExtensionManifest, registerExtension } from '@codingame/monaco-vscode-api/extensions';
import { ownTokenTypes } from '../documents/tokens';
import { grammars } from '../grammars';
import darkThemeUrl from '../themes/dark.json?url';
import lightThemeUrl from '../themes/light.json?url';
import { darkThemeName, lightThemeName, symbolsViewId } from './config';
import { settingsTitle, writeSettingsSections } from './settings';
import { writeViewContributions } from './view-menus';
import { type IViewsRegistry, Registry, ViewExtensions } from './workbench';

const manifest: IExtensionManifest = {
    name: 'decomp-loter-dev',
    publisher: 'decomp-loter-dev',
    version: '1.0.0',
    engines: { vscode: '*' },
    contributes: {
        semanticTokenTypes: ownTokenTypes,
        commands: [
            { command: 'decomp.openFiles', title: 'Open Files...', category: 'File', icon: '$(go-to-file)' },
            { command: 'decomp.openFolder', title: 'Open Folder...', category: 'File', icon: '$(folder-opened)' },
            { command: 'decomp.openNuGetPackage', title: 'Open NuGet Package...', category: 'File', icon: '$(package)' },
            { command: 'decomp.close', title: 'Close' },
            { command: 'decomp.findSymbol', title: 'Search Symbols and Strings...', category: 'Go', icon: '$(search)' },
            { command: 'decomp.openSettings', title: 'Open Decompiler Settings', category: 'Preferences', icon: '$(gear)' },
        ],
        views: {
            explorer: [{ id: symbolsViewId, name: 'Symbols' }],
        },
        menus: {
            'view/title': [
                { command: 'decomp.openFiles', when: `view == ${symbolsViewId}`, group: 'navigation@1' },
                { command: 'decomp.openFolder', when: `view == ${symbolsViewId}`, group: 'navigation@2' },
                { command: 'decomp.openNuGetPackage', when: `view == ${symbolsViewId}`, group: 'navigation@3' },
                { command: 'decomp.findSymbol', when: `view == ${symbolsViewId}`, group: 'navigation@4' },
                { command: 'decomp.openSettings', when: `view == ${symbolsViewId}`, group: 'navigation@5' },
            ],
            'view/item/context': [{ command: 'decomp.close', when: `view == ${symbolsViewId} && viewItem == file` }],
            commandPalette: [{ command: 'decomp.close', when: 'false' }],
        },
        keybindings: [
            { command: 'decomp.close', key: 'delete', when: `focusedView == ${symbolsViewId}` },
            { command: 'decomp.close', key: 'cmd+backspace', when: `isMac && focusedView == ${symbolsViewId}` },
            { command: 'decomp.findSymbol', key: 'ctrl+shift+f', mac: 'cmd+shift+f' },
        ],
        themes: [
            { id: darkThemeName, label: darkThemeName, uiTheme: 'vs-dark', path: './themes/dark.json' },
            { id: lightThemeName, label: lightThemeName, uiTheme: 'vs', path: './themes/light.json' },
        ],
    },
};

export const registration = registerExtension(manifest, ExtensionHostKind.LocalProcess);
registration.registerFileUrl('/themes/dark.json', darkThemeUrl);
registration.registerFileUrl('/themes/light.json', lightThemeUrl);

const viewsRegistry = Registry.as<IViewsRegistry>(ViewExtensions.ViewsRegistry);

// gives the Symbols view the order 1 because the workbench puts a view without an order below the Outline view, whose
// order is 2
viewsRegistry.onViewsRegistered(registered => {
    const symbolsView = registered.flatMap(({ views }) => views).find(view => view.id === symbolsViewId);
    if (symbolsView) {
        (symbolsView as { order?: number }).order = 1;
    }
});

/**
 * Adds the empty Symbols view's text through the views registry, because the workbench doesn't read an extension's
 * `viewsWelcome` contribution. The buttons only work after the commands that open files are registered. Each error text
 * shows below the buttons.
 */
export function addSymbolsWelcome(errorTexts: string[]) {
    const lines = [
        'Open or drop files to list their symbols.',
        '[Open Files](command:decomp.openFiles)',
        '[Open Folder](command:decomp.openFolder)',
        '[Open NuGet Package](command:decomp.openNuGetPackage)',
        ...errorTexts,
    ];
    viewsRegistry.registerViewWelcomeContent(symbolsViewId, { content: lines.join('\n') });
}

/**
 * Registers the commands and menus of `writeViewContributions`, the sections of `writeSettingsSections` and each view's
 * language with the view's extension, so a document's language is the language of the document's view. Gives a language
 * of `grammars` its grammar and its configuration, which color the language's keywords, strings and numbers.
 */
export function registerViews(manifests: Manifest[]) {
    const views = manifests.flatMap(engine => engine.views);
    const languages = views.map(({ language, extension }) => {
        return { id: language, extensions: [extension], ...(grammars[language] && { configuration: `./grammars/${language}.json` }) };
    });

    const known = [...new Set(views.map(view => view.language))].filter(language => grammars[language]);
    const grammarContributions = known.map(language => {
        const { scopeName, unbalancedBracketScopes } = grammars[language];

        return { language, scopeName, path: `./grammars/${language}.tmLanguage.json`, unbalancedBracketScopes };
    });

    const contributes = {
        languages,
        grammars: grammarContributions,
        configuration: writeSettingsSections(manifests),
        ...writeViewContributions(manifests),
    };
    // sets a `displayName` because the Settings editor shows it above the sections
    const viewsManifest = { ...manifest, name: 'decomp-loter-dev-views', displayName: settingsTitle, contributes };
    const registered = registerExtension(viewsManifest, ExtensionHostKind.LocalProcess);

    for (const language of known) {
        registered.registerFileUrl(`/grammars/${language}.tmLanguage.json`, grammars[language].grammarUrl);
        registered.registerFileUrl(`/grammars/${language}.json`, grammars[language].configurationUrl);
    }
}
