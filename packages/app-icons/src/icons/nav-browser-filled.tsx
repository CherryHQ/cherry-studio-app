import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'path',
    {
      d: 'M 12 2.4 C 6.7 2.4 2.4 6.7 2.4 12 C 2.4 17.3 6.7 21.6 12 21.6 C 17.3 21.6 21.6 17.3 21.6 12 C 21.6 6.7 17.3 2.4 12 2.4 Z M 15.4 8.6 L 13.7 13.7 L 8.6 15.4 L 10.3 10.3 Z',
      fill: 'currentColor',
      fillRule: 'evenodd',
      key: 'browser-filled',
    },
  ],
] as const);

export default createIcon(Icon, 'NavBrowserFilledIcon');
