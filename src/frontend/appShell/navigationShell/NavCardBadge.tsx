import { NavigationDock } from '@cherrystudio/ui/components';

import type { MoreModuleId } from './dockTabs';
import { NavIcon } from './NavIcon';

const moduleTones = {
  skills: 'green',
  miniApps: 'indigo',
  drawings: 'amber',
  files: 'teal',
  mcp: 'indigo',
  plugins: 'violet',
  builtinTools: 'slate',
  devices: 'red',
  ssh: 'slate',
  agentMarket: 'blue',
} as const satisfies Record<MoreModuleId, string>;

export function NavCardBadge({ id }: { id: MoreModuleId }) {
  return (
    <NavigationDock.Badge
      tone={moduleTones[id]}
      renderIcon={(props) => <NavIcon id={id} {...props} />}
    />
  );
}
