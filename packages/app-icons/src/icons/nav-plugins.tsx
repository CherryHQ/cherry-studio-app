import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const leads = [
  ['path', { d: 'm19 5 3-3', key: 'lead-tr', stroke: 'currentColor' }],
  ['path', { d: 'm2 22 3-3', key: 'lead-bl', stroke: 'currentColor' }],
  ['path', { d: 'M7.5 13.5 10 11', key: 'prong-1', stroke: 'currentColor' }],
  ['path', { d: 'M10.5 16.5 13 14', key: 'prong-2', stroke: 'currentColor' }],
] as const;

const plugs = [
  {
    d: 'M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4Z',
    key: 'plug-bl',
    stroke: 'currentColor',
  },
  {
    d: 'm12 6 6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z',
    key: 'plug-tr',
    stroke: 'currentColor',
  },
] as const;

const strokeWidth = 1.6;

/** Pinned to Desktop SidebarIcon's `Unplug` glyph for Extensions / Plugins. */
export default createIcon(
  createFilledIcon([...leads, ['path', plugs[0]], ['path', plugs[1]]], { strokeWidth }),
  'NavPluginsIcon',
);

export const NavPluginsFilledIcon = createIcon(
  createFilledIcon(
    [
      ...leads,
      ['path', { ...plugs[0], fill: 'currentColor' }],
      ['path', { ...plugs[1], fill: 'currentColor' }],
    ],
    { strokeWidth, viewBoxPadding: 1 },
  ),
  'NavPluginsFilledIcon',
);
