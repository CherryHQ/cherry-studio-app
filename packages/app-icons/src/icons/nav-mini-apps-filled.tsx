import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'rect',
    {
      x: '3',
      y: '3',
      width: '8',
      height: '8',
      rx: '2.4',
      key: 'tile-tl-filled',
      fill: 'currentColor',
    },
  ],
  [
    'rect',
    {
      x: '13',
      y: '3',
      width: '8',
      height: '8',
      rx: '2.4',
      key: 'tile-tr-filled',
      fill: 'currentColor',
    },
  ],
  [
    'rect',
    {
      x: '3',
      y: '13',
      width: '8',
      height: '8',
      rx: '2.4',
      key: 'tile-bl-filled',
      fill: 'currentColor',
    },
  ],
  [
    'rect',
    {
      x: '13',
      y: '13',
      width: '8',
      height: '8',
      rx: '2.4',
      key: 'tile-br-filled',
      fill: 'currentColor',
    },
  ],
] as const);

export default createIcon(Icon, 'NavMiniAppsFilledIcon');
