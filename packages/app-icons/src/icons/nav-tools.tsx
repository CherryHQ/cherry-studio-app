import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  ['path', { d: 'M 3.6 7.6 H 8.4', key: 'top-left', stroke: 'currentColor' }],
  ['path', { d: 'M 13.6 7.6 H 20.4', key: 'top-right', stroke: 'currentColor' }],
  ['circle', { cx: 11.0, cy: 7.6, key: 'top-knob', r: 2.5, stroke: 'currentColor' }],
  ['path', { d: 'M 3.6 16.4 H 10.8', key: 'bottom-left', stroke: 'currentColor' }],
  ['path', { d: 'M 16.0 16.4 H 20.4', key: 'bottom-right', stroke: 'currentColor' }],
  ['circle', { cx: 13.4, cy: 16.4, key: 'bottom-knob', r: 2.5, stroke: 'currentColor' }],
] as const);

export default createIcon(Icon, 'NavToolsIcon');
