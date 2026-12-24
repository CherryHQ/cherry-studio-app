import { NavigationDock } from '@cherrystudio/ui/components';

import type { MoreModuleId } from '../dockTabs';
import { NavIcon } from '../NavIcon';

const moduleTones = {
  marketplace: 'green',
  miniApps: 'indigo',
  drawings: 'amber',
  files: 'teal',
  plugins: 'violet',
  builtinTools: 'slate',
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
