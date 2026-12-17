import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'path',
    {
      d: 'M 6.0 3.8 H 18.0 C 20.0 3.8 21.6 5.4 21.6 7.4 V 16.6 C 21.6 18.6 20.0 20.2 18.0 20.2 H 6.0 C 4.0 20.2 2.4 18.6 2.4 16.6 V 7.4 C 2.4 5.4 4.0 3.8 6.0 3.8 Z M 6.8 8.7 A 0.75 0.75 0 0 0 6.3 10.0 L 8.6 12.0 L 6.3 14.0 A 0.75 0.75 0 1 0 7.3 15.1 L 10.3 12.6 A 0.75 0.75 0 0 0 10.3 11.4 L 7.3 8.9 A 0.75 0.75 0 0 0 6.8 8.7 Z M 12.2 13.8 A 0.75 0.75 0 0 0 12.2 15.3 H 16.6 A 0.75 0.75 0 0 0 16.6 13.8 Z',
      fill: 'currentColor',
      fillRule: 'evenodd',
      key: 'terminal-filled',
    },
  ],
] as const);

export default createIcon(Icon, 'NavSshFilledIcon');
