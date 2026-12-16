import { type ReactElement } from 'react';

import { type ThemeColorName, useThemeColor } from '@/frontend/hooks/useThemeColor';

import type { MoreModuleId } from './dockTabs';
import { NavIcon } from './NavIcon';

type NavCardBadgeProps = {
  id: MoreModuleId;
  size?: number;
};

const COLOR_TOKEN_BY_MODULE = {
  skills: 'tag-green-foreground',
  agentMarket: 'tag-blue-foreground',
  drawings: 'tag-amber-foreground',
  files: 'chart-3',
  plugins: 'chart-2',
  mcp: 'chart-1',
  builtinTools: 'chart-5',
  devices: 'tag-red-foreground',
  ssh: 'chart-5',
} as const satisfies Record<MoreModuleId, ThemeColorName>;

/** Module icon rendered directly without background tile for the 「更多」 grid cards. */
export function NavCardBadge({ id, size = 22 }: NavCardBadgeProps): ReactElement {
  const iconColor = useThemeColor(COLOR_TOKEN_BY_MODULE[id]);
  return <NavIcon color={iconColor} id={id} size={size} />;
}
