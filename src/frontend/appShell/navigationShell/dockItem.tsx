import type { NavigationDockItem } from '@cherrystudio/ui/components';

import { getNavTitleKey, type NavTabId } from './dockTabs';
import { NavIcon } from './NavIcon';

export function createDockItem(
  id: NavTabId,
  t: (key: string) => string,
  state?: NavigationDockItem<NavTabId>['state'],
): NavigationDockItem<NavTabId> {
  return {
    value: id,
    accessibilityLabel: t(getNavTitleKey(id)),
    renderIcon: (props) => <NavIcon id={id} {...props} />,
    state,
  };
}
