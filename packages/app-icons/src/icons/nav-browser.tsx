import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  ['circle', { cx: 12, cy: 12, key: 'globe', r: 9, stroke: 'currentColor' }],
  ['path', { d: 'M 3.4 12 H 20.6', key: 'equator', stroke: 'currentColor' }],
  [
    'path',
    {
      d: 'M 12 3.2 C 9.4 5.8 8.2 8.8 8.2 12 C 8.2 15.2 9.4 18.2 12 20.8 C 14.6 18.2 15.8 15.2 15.8 12 C 15.8 8.8 14.6 5.8 12 3.2 Z',
      key: 'meridian',
      stroke: 'currentColor',
    },
  ],
] as const);

export default createIcon(Icon, 'NavBrowserIcon');
