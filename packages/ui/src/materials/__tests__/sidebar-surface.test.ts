import { getSidebarSurface } from '../sidebar-surface';

it.each([
  ['light', 'background', 'bg-background/0'],
  ['dark', 'sidebar', 'bg-sidebar/0'],
] as const)('matches the sidebar fade to its %s surface', (theme, token, transparentClassName) => {
  expect(getSidebarSurface(theme)).toEqual({ token, transparentClassName });
});
