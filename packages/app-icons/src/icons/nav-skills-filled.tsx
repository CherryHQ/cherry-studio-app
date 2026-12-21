import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'path',
    {
      d: 'M 9.0 7.4 V 5.4 C 9.0 4.3 9.9 3.4 11.0 3.4 H 13.0 C 14.1 3.4 15.0 4.3 15.0 5.4 V 7.4',
      key: 'handle',
      stroke: 'currentColor',
    },
  ],
  [
    'path',
    {
      d: 'M 6.2 6.8 H 17.8 C 19.7 6.8 21.2 8.3 21.2 10.2 V 17.4 C 21.2 19.3 19.7 20.8 17.8 20.8 H 6.2 C 4.3 20.8 2.8 19.3 2.8 17.4 V 10.2 C 2.8 8.3 4.3 6.8 6.2 6.8 Z M 4.4 12.1 V 13.5 H 9.6 V 12.1 Z M 14.4 12.1 V 13.5 H 19.6 V 12.1 Z M 10.9 11.4 A 0.7 0.7 0 0 0 10.2 12.1 V 13.5 A 0.7 0.7 0 0 0 10.9 14.2 H 13.1 A 0.7 0.7 0 0 0 13.8 13.5 V 12.1 A 0.7 0.7 0 0 0 13.1 11.4 Z',
      fill: 'currentColor',
      fillRule: 'evenodd',
      key: 'case-filled',
    },
  ],
] as const);

export default createIcon(Icon, 'NavSkillsFilledIcon');
