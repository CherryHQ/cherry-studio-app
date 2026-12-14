import { NavigationDock } from '@cherrystudio/ui/components';

import type { MoreModuleId } from './dockTabs';
import { NavIcon } from './NavIcon';

const moduleTones = {
  drawings: 'amber',
  plugins: 'violet',
  marketplace: 'green',
  files: 'blue',
  devices: 'red',
} as const satisfies Record<MoreModuleId, string>;

export function NavCardBadge({ id }: { id: MoreModuleId }) {
  return (
    <NavigationDock.Badge
      tone={moduleTones[id]}
      renderIcon={(props) => <NavIcon id={id} {...props} />}
    />
  );
}
