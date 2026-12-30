import {
    Action2,
    Categories,
    EditorExtensions,
    EditorInput,
    EditorInputCapabilities,
    EditorPaneDescriptor,
    EditorsOrder,
    type IEditorPaneRegistry,
    IEditorService,
    type IUntypedEditorInput,
    MenuId,
    registerAction2,
    Registry,
    type ServicesAccessor,
    SyncDescriptor,
    type ThemeIcon,
    Verbosity,
} from '../start/workbench';
import { createPagePane } from './page-pane';

/**
 * Creates the input class of a tab that shows a page of the site. Every input of the class matches the others, so a
 * group keeps 1 tab of the page.
 */
function createPageInput(typeId: string, name: string, longTitle: string) {
    return class PageInput extends EditorInput {
        static readonly typeId = typeId;

        override get typeId(): string {
            return typeId;
        }

        override get resource(): undefined {
            return undefined;
        }

        override get capabilities(): EditorInputCapabilities {
            return EditorInputCapabilities.Readonly;
        }

        override getName(): string {
            return name;
        }

        // shows the long title in the tab's hover
        override getTitle(verbosity?: Verbosity): string {
            return verbosity === Verbosity.LONG ? longTitle : name;
        }

        override matches(other: EditorInput | IUntypedEditorInput): boolean {
            return other instanceof PageInput;
        }
    };
}

/** Opens the page's last active tab in its group, or a new tab of the page without an open tab of the page. */
export function openPage(editorService: IEditorService, PageInput: ReturnType<typeof createPageInput>) {
    const open = editorService.getEditors(EditorsOrder.MOST_RECENTLY_ACTIVE).find(({ editor }) => editor instanceof PageInput);

    return editorService.openEditor(open?.editor ?? new PageInput(), { pinned: true }, open?.groupId);
}

/**
 * Registers the tab that shows a page of the site and returns the tab's input class. The tab shows its own copy of the
 * page in the template, filled by `fill`. The ids of the tab's input and pane start with `id`, like `decomp.about`.
 */
export function registerPageTab(
    id: string,
    name: string,
    longTitle: string,
    template: HTMLTemplateElement,
    fill?: (page: HTMLElement) => void,
) {
    const PageInput = createPageInput(`${id}Input`, name, longTitle);
    const PagePane = createPagePane(`${id}Pane`, template, fill);

    Registry.as<IEditorPaneRegistry>(EditorExtensions.EditorPane).registerEditorPane(
        EditorPaneDescriptor.create(PagePane, PagePane.typeId, name),
        [new SyncDescriptor(PageInput)],
    );

    return PageInput;
}

/** Registers the command that opens a page's tab, in the command palette's Help category and as a title bar icon. */
export function registerPageAction(
    id: string,
    title: string,
    icon: ThemeIcon,
    titleBarOrder: number,
    PageInput: ReturnType<typeof createPageInput>,
) {
    registerAction2(class ShowPageAction extends Action2 {
        constructor() {
            super({
                id,
                title: { value: title, original: title },
                category: Categories.Help,
                icon,
                f1: true,
                menu: { id: MenuId.TitleBar, group: 'navigation', order: titleBarOrder },
            });
        }

        override async run(accessor: ServicesAccessor) {
            await openPage(accessor.get(IEditorService), PageInput);
        }
    });
}
