import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  [
    'rect',
    { fill: 'currentColor', height: 2.2, key: 'top-bar', rx: 1.1, width: 17.6, x: 3.2, y: 6.5 },
  ],
  ['circle', { cx: 10.6, cy: 7.6, fill: 'currentColor', key: 'top-knob-filled', r: 3.1 }],
  [
    'rect',
    { fill: 'currentColor', height: 2.2, key: 'bottom-bar', rx: 1.1, width: 17.6, x: 3.2, y: 15.3 },
  ],
  ['circle', { cx: 13.8, cy: 16.4, fill: 'currentColor', key: 'bottom-knob-filled', r: 3.1 }],
] as const);

export default createIcon(Icon, 'NavToolsFilledIcon');
