import { productConfiguration } from '../start/config';
import { Codicon } from '../start/workbench';
import { registerPageAction, registerPageTab } from './page-input';
import { fillSupportNote } from './support';
import supportCodeUrl from './support-code.svg?url';

const supportTitle = `Support ${productConfiguration!.nameLong}`;
const SupportInput = registerPageTab(
    'decomp.support',
    'Support',
    supportTitle,
    document.querySelector<HTMLTemplateElement>('#support-page-template')!,
    note => void fillSupportNote(note, supportCodeUrl),
);

// shows as Help: Support decomp.loter.dev in the command palette and as a heart at the title bar's right end
registerPageAction('decomp.showSupport', supportTitle, Codicon.heart, 2, SupportInput);
