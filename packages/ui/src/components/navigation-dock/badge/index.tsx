import { useThemeColor } from '../../../utils/use-theme-color';
import type { DockIcon } from '../types';

const colors = {
  green: 'tag-green-foreground',
  amber: 'tag-amber-foreground',
  teal: 'chart-3',
  indigo: 'chart-1',
  violet: 'chart-2',
  slate: 'chart-5',
  red: 'tag-red-foreground',
  blue: 'tag-blue-foreground',
} as const;

export function DockBadge({
  tone,
  renderIcon,
}: {
  tone: keyof typeof colors;
  renderIcon: DockIcon;
}) {
  const color = useThemeColor(colors[tone]);
  return renderIcon({ color, filled: false, size: 24 });
}
