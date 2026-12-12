import type { ThemeName } from 'uniwind';

const DARK_SURFACE = { token: 'sidebar', transparentClassName: 'bg-sidebar/0' } as const;
const LIGHT_SURFACE = { token: 'background', transparentClassName: 'bg-background/0' } as const;

export function getSidebarSurface(theme: ThemeName) {
  return theme === 'dark' ? DARK_SURFACE : LIGHT_SURFACE;
}
