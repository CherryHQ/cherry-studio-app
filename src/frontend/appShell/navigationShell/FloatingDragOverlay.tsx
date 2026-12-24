import { NavigationDock } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { parseMiniAppDockTabId } from '@/shared/data/preference/preferenceSchema';

import { getNavTitleKey, resolveDockDragPreview } from './dockTabs';
import { NavIcon } from './NavIcon';
import {
  type NavDragPosition,
  type NavDragState,
  useNavigationShellInteraction,
  useNavigationShellLayout,
} from './state';
import { useMiniAppDockMetaMap } from './useMiniAppDockMetaMap';

/** Floating glass pill that tracks above the finger and hands off smoothly when entering the dock. */
export function FloatingDragOverlay() {
  const { dragPosition, dragState } = useNavigationShellInteraction();
  if (!dragState) return null;
  return <FloatingDragOverlayContent dragPosition={dragPosition} dragState={dragState} />;
}

function FloatingDragOverlayContent({
  dragPosition,
  dragState,
}: {
  dragPosition: NavDragPosition;
  dragState: NavDragState;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage ?? i18n?.language ?? 'en';

  const { pinnedTabs } = useNavigationShellLayout();
  const preview = resolveDockDragPreview(pinnedTabs, dragState);
  const metaMap = useMiniAppDockMetaMap([dragState.id], locale);
  const appId = parseMiniAppDockTabId(dragState.id);
  const meta = appId ? metaMap.get(appId) : undefined;
  return (
    <NavigationDock.Drag
      position={dragPosition}
      hidden={dragState.overDock && preview.canDrop && !dragState.draggingOut}
      label={meta?.label ?? t(getNavTitleKey(dragState.id))}
      renderIcon={(props) => (
        <NavIcon id={dragState.id} miniAppIconUri={meta?.iconUri} {...props} />
      )}
    />
  );
}
