import { createFilledIcon } from '../create-filled-icon';
import { createIcon } from '../create-icon';

const Icon = createFilledIcon([
  ['circle', { cx: 6.8, cy: 12.0, key: 'hub', r: 2.8, stroke: 'currentColor' }],
  ['circle', { cx: 17.2, cy: 6.4, key: 'node-top', r: 2.6, stroke: 'currentColor' }],
  ['circle', { cx: 17.2, cy: 17.6, key: 'node-bottom', r: 2.6, stroke: 'currentColor' }],
  ['path', { d: 'M 9.3 10.6 L 14.9 7.7', key: 'link-top', stroke: 'currentColor' }],
  ['path', { d: 'M 9.3 13.4 L 14.9 16.3', key: 'link-bottom', stroke: 'currentColor' }],
] as const);

export default createIcon(Icon, 'NavMcpIcon');
