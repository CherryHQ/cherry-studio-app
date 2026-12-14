import { createDesktopIcon } from '../create-desktop-icon';
import { createIcon } from '../create-icon';

const Icon = createDesktopIcon([
  ['path', { d: 'M3 7h2.5m5 0H21M3 17h10.5m5 0H21', key: 'tracks' }],
  ['circle', { cx: '8', cy: '7', r: '2.5', key: 'upper' }],
  ['circle', { cx: '16', cy: '17', r: '2.5', key: 'lower' }],
]);

export default createIcon(Icon, 'SlidersHorizontalTwoIcon');
