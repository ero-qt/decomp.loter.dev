import type { IWorkbenchConstructionOptions } from '@codingame/monaco-vscode-api';

export const darkThemeName = 'decomp.loter.dev Dark';
export const lightThemeName = 'decomp.loter.dev Light';
export const symbolsViewId = 'decomp.symbols';
/** The URI scheme of the rows' documents. */
export const documentScheme = 'decomp';

export const productConfiguration: IWorkbenchConstructionOptions['productConfiguration'] = {
    nameShort: 'decomp.loter.dev',
    nameLong: 'decomp.loter.dev',
};

/**
 * The settings that set the window's title, follow the system's color scheme with the site's themes, hide the unused
 * parts, color documents on the page's own thread and make documents follow the indentation settings.
 */
export const configurationDefaults: Record<string, unknown> = {
    'window.title': '${activeEditorShort}${separator}${appName}',
    'workbench.preferredDarkColorTheme': darkThemeName,
    'workbench.preferredLightColorTheme': lightThemeName,
    'window.autoDetectColorScheme': true,
    'workbench.tips.enabled': false,
    'workbench.layoutControl.enabled': false,
    'workbench.activityBar.location': 'hidden',
    // colors on the page's own thread because the workbench loses the tokens of its TextMate worker when their messages
    // come while the page is busy, which leaves the `<` of an operator red like a bracket without its pair
    'editor.experimental.asyncTokenization': false,
    // keeps a changed indentation setting because the workbench otherwise detects the old text's indentation again and
    // ignores the setting
    'editor.detectIndentation': false,
};

// opens the side bar with the Symbols view because the workbench hides the side bar in a window without a folder
export const defaultLayout: IWorkbenchConstructionOptions['defaultLayout'] = {
    force: true,
    views: [{ id: symbolsViewId }],
};
