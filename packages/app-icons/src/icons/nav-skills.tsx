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
    'rect',
    {
      height: 12.8,
      key: 'case',
      rx: 3.0,
      stroke: 'currentColor',
      width: 17.6,
      x: 3.2,
      y: 7.4,
    },
  ],
  ['path', { d: 'M 3.4 12.8 H 10.1', key: 'divider-left', stroke: 'currentColor' }],
  ['path', { d: 'M 13.9 12.8 H 20.6', key: 'divider-right', stroke: 'currentColor' }],
  [
    'rect',
    {
      height: 3.2,
      key: 'clasp',
      rx: 1.0,
      stroke: 'currentColor',
      width: 3.6,
      x: 10.2,
      y: 11.2,
    },
  ],
] as const);

export default createIcon(Icon, 'NavSkillsIcon');
