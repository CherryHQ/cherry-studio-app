import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'rect',
    {
      x: '3.5',
      y: '3.5',
      width: '7',
      height: '7',
      rx: '2',
      key: 'tile-tl',
      stroke: 'currentColor',
    },
  ],
  [
    'rect',
    {
      x: '13.5',
      y: '3.5',
      width: '7',
      height: '7',
      rx: '2',
      key: 'tile-tr',
      stroke: 'currentColor',
    },
  ],
  [
    'rect',
    {
      x: '3.5',
      y: '13.5',
      width: '7',
      height: '7',
      rx: '2',
      key: 'tile-bl',
      stroke: 'currentColor',
    },
  ],
  [
    'path',
    {
      d: 'M17 13.8V20.2M13.8 17H20.2',
      key: 'tile-br-plus',
      stroke: 'currentColor',
    },
  ],
] as const);

export default createIcon(Icon, 'NavMiniAppsIcon');
