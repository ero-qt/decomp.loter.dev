import { Codicon } from '../start/workbench';
import { registerPageAction, registerPageTab } from './page-input';

const PrivacyInput = registerPageTab('decomp.privacy', 'Privacy', 'Privacy', document.querySelector<HTMLTemplateElement>('#privacy-page-template')!);

// shows as Help: Privacy in the command palette and as a shield left of the title bar's heart
registerPageAction('decomp.showPrivacy', 'Privacy', Codicon.shield, 1, PrivacyInput);
