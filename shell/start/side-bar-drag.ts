import { StandaloneServices } from '@codingame/monaco-vscode-api/services';
import { CompositeDragAndDropObserver, IViewDescriptorService, IWorkbenchLayoutService, Parts, Position, ViewContainerLocation } from './workbench';

// the same distance and delay as for the panel and the secondary side bar in the workbench's editorPart.js
const edgeDistance = 100;
const openDelayMs = 200;

/**
 * Opens the hidden side bar while a view is dragged near the side bar's edge of the editor area, because the workbench
 * only opens the panel and the secondary side bar during a drag. Closes the side bar again when the drag ends without a
 * view in the side bar.
 */
export function openSideBarOnDrag() {
    const layoutService = StandaloneServices.get(IWorkbenchLayoutService);
    const viewDescriptorService = StandaloneServices.get(IViewDescriptorService);

    // the element that covers the editor area while a view is dragged
    const overlay = document.querySelector<HTMLElement>('.part.editor > .drop-block-overlay')!;
    let openTimeout: ReturnType<typeof setTimeout> | undefined;
    let isOpenedByDrag = false;

    function openSideBar() {
        layoutService.setPartHidden(false, Parts.SIDEBAR_PART);
        isOpenedByDrag = true;
    }

    function cancelOpening() {
        clearTimeout(openTimeout);
        openTimeout = undefined;
    }

    CompositeDragAndDropObserver.INSTANCE.registerTarget(overlay, {
        onDragOver({ eventData }) {
            const { left, right } = overlay.getBoundingClientRect();
            const isSideBarLeft = layoutService.getSideBarPosition() === Position.LEFT;
            const distance = isSideBarLeft ? eventData.clientX - left : right - eventData.clientX;

            if (distance >= edgeDistance || layoutService.isVisible(Parts.SIDEBAR_PART)) {
                cancelOpening();
            } else {
                openTimeout ??= setTimeout(openSideBar, openDelayMs);
            }
        },
        onDragLeave: cancelOpening,
        onDragEnd() {
            cancelOpening();

            const containers = viewDescriptorService.getViewContainersByLocation(ViewContainerLocation.Sidebar);
            const hasViews = containers.some(container => {
                return viewDescriptorService.getViewContainerModel(container).activeViewDescriptors.length > 0;
            });

            if (isOpenedByDrag && !hasViews) {
                layoutService.setPartHidden(true, Parts.SIDEBAR_PART);
            }

            isOpenedByDrag = false;
        },
    });
}
