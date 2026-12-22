import { NavigationDock } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { getNavTitleKey, resolveDockDragPreview } from './dockTabs';
import { NavIcon } from './NavIcon';
import {
  type NavDragPosition,
  type NavDragState,
  useNavigationShellInteraction,
  useNavigationShellLayout,
} from './state';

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
  const { t } = useTranslation();

  const { pinnedTabs } = useNavigationShellLayout();
  const preview = resolveDockDragPreview(pinnedTabs, dragState);
  return (
    <NavigationDock.Drag
      position={dragPosition}
      hidden={dragState.overDock && preview.canDrop && !dragState.draggingOut}
      label={t(getNavTitleKey(dragState.id))}
      renderIcon={(props) => <NavIcon id={dragState.id} {...props} />}
    />
  );
}
