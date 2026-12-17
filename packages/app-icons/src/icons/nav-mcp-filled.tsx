import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'path',
    {
      d: 'M 9.0 10.8 L 15.1 7.5',
      key: 'link-top-filled',
      stroke: 'currentColor',
    },
  ],
  [
    'path',
    {
      d: 'M 9.0 13.2 L 15.1 16.5',
      key: 'link-bottom-filled',
      stroke: 'currentColor',
    },
  ],
  ['circle', { cx: 6.6, cy: 12.0, fill: 'currentColor', key: 'hub-filled', r: 3.4 }],
  ['circle', { cx: 17.3, cy: 6.3, fill: 'currentColor', key: 'node-top-filled', r: 3.1 }],
  ['circle', { cx: 17.3, cy: 17.7, fill: 'currentColor', key: 'node-bottom-filled', r: 3.1 }],
] as const);

export default createIcon(Icon, 'NavMcpFilledIcon');
