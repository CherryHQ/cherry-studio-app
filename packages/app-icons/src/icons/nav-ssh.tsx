import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'rect',
    {
      height: 15.2,
      key: 'terminal',
      rx: 3.2,
      stroke: 'currentColor',
      width: 18.0,
      x: 3.0,
      y: 4.4,
    },
  ],
  ['path', { d: 'M 7.2 9.4 L 10.2 12.0 L 7.2 14.6', key: 'prompt', stroke: 'currentColor' }],
  ['path', { d: 'M 12.4 14.6 H 16.4', key: 'cursor', stroke: 'currentColor' }],
] as const);

export default createIcon(Icon, 'NavSshIcon');
