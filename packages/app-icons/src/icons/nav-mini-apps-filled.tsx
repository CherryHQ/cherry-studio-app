import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'rect',
    { fill: 'currentColor', height: 7.8, key: 'tile-tl', rx: 2.5, width: 7.8, x: 3.1, y: 3.1 },
  ],
  [
    'rect',
    { fill: 'currentColor', height: 7.8, key: 'tile-bl', rx: 2.5, width: 7.8, x: 3.1, y: 13.1 },
  ],
  [
    'rect',
    { fill: 'currentColor', height: 7.8, key: 'tile-br', rx: 2.5, width: 7.8, x: 13.1, y: 13.1 },
  ],
  [
    'path',
    {
      d: 'M 18.51 3.36 L 20.64 5.49 A 2 2 0 0 1 20.64 8.31 L 18.51 10.44 A 2 2 0 0 1 15.69 10.44 L 13.56 8.31 A 2 2 0 0 1 13.56 5.49 L 15.69 3.36 A 2 2 0 0 1 18.51 3.36 Z',
      fill: 'currentColor',
      key: 'tile-tr-diamond',
    },
  ],
] as const);

export default createIcon(Icon, 'NavMiniAppsFilledIcon');
