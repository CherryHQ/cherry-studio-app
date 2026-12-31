import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'rect',
    { height: 7, key: 'tile-tl', rx: 2.2, stroke: 'currentColor', width: 7, x: 3.5, y: 3.5 },
  ],
  [
    'rect',
    { height: 7, key: 'tile-bl', rx: 2.2, stroke: 'currentColor', width: 7, x: 3.5, y: 13.5 },
  ],
  [
    'rect',
    { height: 7, key: 'tile-br', rx: 2.2, stroke: 'currentColor', width: 7, x: 13.5, y: 13.5 },
  ],
  [
    'path',
    {
      d: 'M 18.3 3.72 L 20.28 5.7 A 1.7 1.7 0 0 1 20.28 8.1 L 18.3 10.08 A 1.7 1.7 0 0 1 15.9 10.08 L 13.92 8.1 A 1.7 1.7 0 0 1 13.92 5.7 L 15.9 3.72 A 1.7 1.7 0 0 1 18.3 3.72 Z',
      key: 'tile-tr-diamond',
      stroke: 'currentColor',
    },
  ],
] as const);

export default createIcon(Icon, 'NavMiniAppsIcon');
