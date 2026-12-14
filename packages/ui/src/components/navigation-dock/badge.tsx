import { View } from 'react-native';

import { useThemeColor } from '../../utils/use-theme-color';
import type { DockIcon } from './types';

const colors = {
  amber: ['bg-tag-amber', 'tag-amber-foreground'],
  violet: ['overflow-hidden', 'chart-2'],
  green: ['bg-tag-green', 'tag-green-foreground'],
  blue: ['bg-info-subtle', 'info-subtle-foreground'],
  red: ['bg-tag-red', 'tag-red-foreground'],
} as const;

export function DockBadge({
  tone,
  renderIcon,
}: {
  tone: keyof typeof colors;
  renderIcon: DockIcon;
}) {
  const [background, foreground] = colors[tone];
  const color = useThemeColor(foreground);
  return (
    <View className={`${background} h-10 w-10 items-center justify-center rounded-xl`}>
      {tone === 'violet' ? <View className="bg-chart-2 absolute inset-0 opacity-15" /> : null}
      {renderIcon({ color, filled: false, size: 20 })}
    </View>
  );
}
