import { getService } from '@codingame/monaco-vscode-api/services';
import { productConfiguration } from './config';
import { createPageInput, openPage } from './page-input';
import { createPagePane } from './page-pane';
import {
    CommandsRegistry,
    EditorExtensions,
    EditorPaneDescriptor,
    type IEditorPaneRegistry,
    IEditorService,
    Registry,
    SyncDescriptor,
} from './workbench';

// copies the About page that shows before the workbench renders into the About tab's template, because that page
// stays on screen until the About tab opens
const firstPaint = document.querySelector('.first-paint')!;
const aboutTemplate = document.createElement('template');
aboutTemplate.content.append(firstPaint.firstElementChild!.cloneNode(true));

const AboutInput = createPageInput('decomp.aboutInput', 'About', `About ${productConfiguration!.nameLong}`);
const AboutPane = createPagePane('decomp.aboutPane', aboutTemplate);

Registry.as<IEditorPaneRegistry>(EditorExtensions.EditorPane).registerEditorPane(
    EditorPaneDescriptor.create(AboutPane, AboutPane.typeId, 'About'),
    [new SyncDescriptor(AboutInput)],
);

/**
 * Opens the About tab and makes Help: About open it, because the workbench's About dialog shows nothing on this page.
 */
export async function startAbout() {
    // registers after the workbench's own Help: About handler because the newest handler of a command runs
    CommandsRegistry.registerCommand('workbench.action.showAboutDialog', accessor => openPage(accessor.get(IEditorService), AboutInput));
    await openPage(await getService(IEditorService), AboutInput);
    firstPaint.remove();
}
