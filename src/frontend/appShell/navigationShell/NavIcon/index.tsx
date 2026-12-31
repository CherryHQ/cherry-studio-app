import { NavigationDock, type DockIconProps } from '@cherrystudio/ui/components';
import type { ReactElement } from 'react';

import { isMiniAppDockTabId } from '@/shared/data/preference/preferenceSchema';

import type { NavTabId } from '../manifest';
import { getNavMonochromeIcons, MINI_APP_FALLBACK_ICON } from '../navIconRegistry';

/** Route identity selects the monochrome dock/rail artwork from NAV_ICON_ENUM. */
export function NavIcon({
  id,
  filled,
  miniAppIconUri,
  ...props
}: DockIconProps & { id: NavTabId; miniAppIconUri?: string | null }): ReactElement {
  if (isMiniAppDockTabId(id)) {
    if (miniAppIconUri) {
      return <NavigationDock.ImageIcon size={props.size} uri={miniAppIconUri} />;
    }
    const FallbackIcon = filled ? MINI_APP_FALLBACK_ICON.filled : MINI_APP_FALLBACK_ICON.outline;
    return <FallbackIcon {...props} />;
  }
  const entry = getNavMonochromeIcons(id);
  const Icon = filled ? entry.filled : entry.outline;
  return <Icon {...props} />;
}
