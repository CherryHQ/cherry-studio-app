import { NavigationDock } from '@cherrystudio/ui/components';
import type { DockFeedback, NavigationDockProps } from '@cherrystudio/ui/components';
import { memo, type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { FeatureGuideTarget } from '@/frontend/appShell/featureGuide';
import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import { createDockItem } from './dockItem';
import { type DockDragPreviewState, type NavTabId, resolveDockDragPreview } from './dockTabs';
import { type NavDragState, type useNavigationShell, useNavigationShellInteraction } from './state';
import { usePinDragGesture } from './usePinDragGesture';

const DockMiddleTabGestureWrapper = memo(function DockMiddleTabGestureWrapper({
  children,
  tabId,
}: {
  children: ReactNode;
  tabId: NavigationPinTabId;
}) {
  const panGesture = usePinDragGesture(tabId, 'dock');
  return <NavigationDock.DragHandle gesture={panGesture}>{children}</NavigationDock.DragHandle>;
});

function wrapCompactDockItem(id: NavTabId, children: ReactNode) {
  if (id === 'chat') return children;
  if (id === 'more') {
    return (
      <FeatureGuideTarget fill targetId="nav.dock_more">
        {children}
      </FeatureGuideTarget>
    );
  }
  return <DockMiddleTabGestureWrapper tabId={id}>{children}</DockMiddleTabGestureWrapper>;
}

function wrapVerticalRailItem(id: NavTabId, children: ReactNode) {
  if (id === 'chat') return children;
  if (id === 'more') {
    return <FeatureGuideTarget targetId="nav.dock_more">{children}</FeatureGuideTarget>;
  }
  return <DockMiddleTabGestureWrapper tabId={id}>{children}</DockMiddleTabGestureWrapper>;
}

function getFeedback(
  drag: NavDragState | null,
  preview: DockDragPreviewState,
  t: (key: string) => string,
): DockFeedback | undefined {
  if (!drag) return undefined;
  const tray =
    drag.overDock && preview.canDrop
      ? 'accepted'
      : drag.overDock && preview.isFull
        ? 'full'
        : drag.source === 'more'
          ? 'candidate'
          : 'idle';
  if (drag.source === 'dock')
    return { tray, status: drag.draggingOut ? { label: t('navigation.dropToUnpin') } : undefined };
  if (tray === 'accepted') return { tray, status: { label: t('navigation.dropToPin') } };
  if (tray === 'full')
    return { tray, status: { label: t('navigation.dockFullToast'), muted: true } };
  return { tray };
}

export function useNavigationDock(
  shell: ReturnType<typeof useNavigationShell>,
  visible: boolean,
): NavigationDockProps<NavTabId> {
  const { t } = useTranslation();
  const { dragState } = useNavigationShellInteraction();
  const { pinnedTabs, activeDockTab, isAtRoot, navigateToDestination, registerDockRect } = shell;
  const preview = useMemo(
    () => resolveDockDragPreview(pinnedTabs, dragState),
    [pinnedTabs, dragState],
  );
  const items = useMemo(() => {
    const result = preview.tabs.map((id) =>
      createDockItem(
        id,
        t,
        dragState?.source === 'more' && preview.previewTabId === id
          ? 'insert'
          : dragState?.source === 'dock' && dragState.id === id && !dragState.draggingOut
            ? 'move'
            : undefined,
      ),
    );
    // A pending removal must keep its original gesture target alive until release or cancellation.
    if (
      dragState?.source === 'dock' &&
      dragState.draggingOut &&
      !preview.tabs.includes(dragState.id)
    ) {
      const insertAt = Math.min(result.length, Math.max(1, pinnedTabs.indexOf(dragState.id) + 1));
      result.splice(insertAt, 0, createDockItem(dragState.id, t, 'detached'));
    }
    return result;
  }, [dragState, pinnedTabs, preview, t]);

  return {
    visible,
    atRoot: isAtRoot,
    onBoundsChange: registerDockRect,
    value: activeDockTab,
    items,
    onValueChange: navigateToDestination,
    wrapItem: shell.shellMode === 'compact-dock' ? wrapCompactDockItem : wrapVerticalRailItem,
    drag: getFeedback(dragState, preview, t),
  };
}
