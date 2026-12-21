import type { NavigationDockItem } from '@cherrystudio/ui/components';

import { getNavTitleKey, type NavTabId } from './dockTabs';
import { NavIcon } from './NavIcon';

export type DockItemMeta = {
  label?: string;
  iconUri?: string | null;
};

export function createDockItem(
  id: NavTabId,
  t: (key: string) => string,
  state?: NavigationDockItem<NavTabId>['state'],
  meta?: DockItemMeta,
): NavigationDockItem<NavTabId> {
  return {
    value: id,
    accessibilityLabel: meta?.label ?? t(getNavTitleKey(id)),
    renderIcon: (props) => <NavIcon id={id} miniAppIconUri={meta?.iconUri} {...props} />,
    state,
  };
}
