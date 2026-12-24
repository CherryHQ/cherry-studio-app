import type { NavigationDockItem } from '@cherrystudio/ui/components';

import type { Translate } from '@/frontend/i18n';

import { getNavTitleKey, type NavTabId } from './dockTabs';
import { NavIcon } from './NavIcon';

export type DockItemMeta = {
  label?: string;
  iconUri?: string | null;
};

export function createDockItem(
  id: NavTabId,
  t: Translate,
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
