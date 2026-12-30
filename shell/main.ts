import '@codingame/monaco-vscode-extension-api/localExtensionHost';
import { initialize } from '@codingame/monaco-vscode-api';
import { StandaloneServices } from '@codingame/monaco-vscode-api/services';
import editorWorkerUrl from '@codingame/monaco-vscode-api/workers/editor.worker?worker&url';
import configurationOverride from '@codingame/monaco-vscode-configuration-service-override';
import { createIndexedDBProviders } from '@codingame/monaco-vscode-files-service-override';
import languagesOverride from '@codingame/monaco-vscode-languages-service-override';
import modelOverride from '@codingame/monaco-vscode-model-service-override';
import notificationsOverride from '@codingame/monaco-vscode-notifications-service-override';
import outlineOverride from '@codingame/monaco-vscode-outline-service-override';
import preferencesOverride from '@codingame/monaco-vscode-preferences-service-override';
import textmateOverride from '@codingame/monaco-vscode-textmate-service-override';
import themeOverride from '@codingame/monaco-vscode-theme-service-override';
import workbenchOverride from '@codingame/monaco-vscode-workbench-service-override';
import { startAbout } from './pages/about';
import { configurationDefaults, defaultLayout, productConfiguration } from './start/config';
import { deferHoverDelegates } from './start/hovers';
import './start/registration';
import './pages/privacy-tab';
import './pages/support-tab';
import { openSideBarOnDrag } from './start/side-bar-drag';
import './start/site-engines';
import { ICodeEditorService, type IMonacoEnvironment, ISplashStorageService } from './start/workbench';
// registers Go to File and Go to Symbol in Workspace without the search service because its override makes the start
// much bigger
import '@codingame/monaco-vscode-api/vscode/vs/workbench/contrib/search/browser/searchQuickAccess.contribution';

// worker label -> the worker's URL
const workerUrls: Record<string, string> = { editorWorkerService: editorWorkerUrl };
const knownUrls = new Set(Object.values(workerUrls));

// passes each worker's URL through a trusted types policy because the site's content security policy blocks an
// untrusted worker URL
const workerPolicy = self.trustedTypes?.createPolicy('editor-worker', {
    createScriptURL(url: string) {
        if (!knownUrls.has(url)) {
            throw new TypeError(`'${url}' isn't the URL of an editor's worker`);
        }

        return url;
    },
});
const environment: IMonacoEnvironment = {
    getWorker(_, label) {
        const url = workerUrls[label];
        // casts the trusted URL to a string because TypeScript's `Worker` doesn't take a `TrustedScriptURL`
        const workerUrl = url && ((workerPolicy?.createScriptURL(url) ?? url) as string);

        return workerUrl ? new Worker(workerUrl, { type: 'module' }) : undefined;
    },
};
Object.assign(globalThis, { MonacoEnvironment: environment });
deferHoverDelegates();
// keeps the user's settings and keybindings in the browser's IndexedDB like vscode.dev, so they stay after a reload
await createIndexedDBProviders();

await initialize(
    {
        ...configurationOverride(),
        ...themeOverride(),
        ...languagesOverride(),
        ...modelOverride(),
        ...notificationsOverride(),
        ...outlineOverride(),
        ...preferencesOverride(),
        ...textmateOverride(),
        ...workbenchOverride(),
        // drops the colors that the workbench saves for a splash screen because the page doesn't have a splash screen
        [ISplashStorageService.toString()]: { async saveWindowSplash() {} },
    },
    document.getElementById('workbench')!,
    {
        productConfiguration,
        configurationDefaults: {
            ...configurationDefaults,
            // turns off the browser's `EditContext` on a touch screen because an input with an `EditContext` is never
            // read-only for the browser, which then opens the keyboard with each document
            'editor.editContext': !matchMedia('(pointer: coarse)').matches,
        },
        defaultLayout,
    },
);

// makes a read-only editor's input read-only for the browser too, so a phone's keyboard stays closed. Sets the option
// on each editor because the workbench drops the default of a setting without a schema, like `editor.domReadOnly`
StandaloneServices.get(ICodeEditorService).onCodeEditorAdd(editor => editor.updateOptions({ domReadOnly: true }));

openSideBarOnDrag();
await startAbout();
await import('./start/extension');
