import { NavigationDock } from '@cherrystudio/ui/components';
import type { DockFeedback, NavigationDockProps } from '@cherrystudio/ui/components';
import { memo, type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { FeatureGuideTarget } from '@/frontend/appShell/featureGuide';
import {
  parseMiniAppDockTabId,
  type NavigationDockPinId,
} from '@/shared/data/preference/preferenceSchema';

import { createDockItem } from './dockItem';
import { type DockDragPreviewState, type NavTabId, resolveDockDragPreview } from './dockTabs';
import { type NavDragState, type useNavigationShell, useNavigationShellInteraction } from './state';
import { useMiniAppDockMetaMap } from './useMiniAppDockMetaMap';
import { usePinDragGesture } from './usePinDragGesture';

const DockMiddleTabGestureWrapper = memo(function DockMiddleTabGestureWrapper({
  children,
  tabId,
}: {
  children: ReactNode;
  tabId: NavigationDockPinId;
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
  const { t, i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage ?? i18n?.language ?? 'en';
  const { dragState } = useNavigationShellInteraction();
  const { pinnedTabs, activeDockTab, isAtRoot, navigateToDestination, registerDockRect } = shell;
  const metaIds = useMemo(
    () => (dragState ? [...pinnedTabs, dragState.id] : pinnedTabs),
    [dragState, pinnedTabs],
  );
  const miniAppMetaMap = useMiniAppDockMetaMap(metaIds, locale);
  const preview = useMemo(
    () => resolveDockDragPreview(pinnedTabs, dragState),
    [pinnedTabs, dragState],
  );
  const items = useMemo(() => {
    const getMeta = (id: NavTabId) => {
      const appId = parseMiniAppDockTabId(id);
      return appId ? miniAppMetaMap.get(appId) : undefined;
    };
    const result = preview.tabs.map((id) =>
      createDockItem(
        id,
        t,
        dragState?.source === 'more' && preview.previewTabId === id
          ? 'insert'
          : dragState?.source === 'dock' && dragState.id === id && !dragState.draggingOut
            ? 'move'
            : undefined,
        getMeta(id),
      ),
    );
    // A pending removal must keep its original gesture target alive until release or cancellation.
    if (
      dragState?.source === 'dock' &&
      dragState.draggingOut &&
      !preview.tabs.includes(dragState.id)
    ) {
      const insertAt = Math.min(result.length, Math.max(1, pinnedTabs.indexOf(dragState.id) + 1));
      result.splice(
        insertAt,
        0,
        createDockItem(dragState.id, t, 'detached', getMeta(dragState.id)),
      );
    }
    return result;
  }, [dragState, miniAppMetaMap, pinnedTabs, preview, t]);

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
