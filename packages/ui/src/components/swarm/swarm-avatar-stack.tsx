import { Text, View } from 'react-native';

import { cn } from '../../utils';
import type { SwarmAvatarStackProps } from './swarm.types';

const DEFAULT_MAX_VISIBLE = 4;
const DEFAULT_AVATAR_SIZE = 24;

export function SwarmAvatarStack({
  items,
  maxVisible = DEFAULT_MAX_VISIBLE,
  size = DEFAULT_AVATAR_SIZE,
  testID,
}: SwarmAvatarStackProps) {
  const visible = items.slice(0, maxVisible);
  const overflow = Math.max(0, items.length - visible.length);

  return (
    <View className="flex-row items-center" testID={testID}>
      {visible.map((item, index) => (
        <View
          className={cn(
            'items-center justify-center overflow-hidden rounded-full border-2 border-card bg-secondary',
            index > 0 && '-ml-2',
          )}
          key={item.key}
        >
          {item.render(size)}
        </View>
      ))}
      {overflow > 0 ? (
        <View className="-ml-2 h-6 min-w-6 items-center justify-center rounded-full border-2 border-card bg-secondary px-1.5">
          <Text className="font-mono font-medium text-xs text-muted-foreground">+{overflow}</Text>
        </View>
      ) : null}
    </View>
  );
}
