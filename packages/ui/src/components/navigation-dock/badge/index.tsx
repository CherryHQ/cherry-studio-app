import { Image } from '@ui/components/image';
import type { IconSource } from '@ui/icons/types';
import { View } from 'react-native';
import { useUniwind } from 'uniwind';

/** Rounded launchpad artwork badge rendered inside More module cards. */
export function DockBadge({ source }: { source: IconSource }) {
  const { theme } = useUniwind();

  return (
    <View className="border-continuous size-9 overflow-hidden rounded-xl" collapsable={false}>
      <Image
        accessibilityIgnoresInvertColors
        cachePolicy="memory-disk"
        className="size-9"
        contentFit="cover"
        source={theme === 'dark' ? source.dark : source.light}
      />
    </View>
  );
}
