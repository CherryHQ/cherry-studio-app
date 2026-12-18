import { Text, View } from 'react-native';

import { BackgroundPressExclusion } from '../background-press';
import { Image } from '../image';
import { TactilePressable } from '../tactile-pressable';

const DEFAULT_MAX_VISIBLE = 3;

export type ToolImageThumbnailItem = {
  accessibilityLabel: string;
  id: string;
  /** Resolved local/remote/data image URI; renders a quiet placeholder tile while loading. */
  uri?: string;
};

export type ToolImageThumbnailStripProps = {
  items: readonly ToolImageThumbnailItem[];
  /** Maximum visible rounded thumbnails before collapsing into a `+N` badge. Defaults to 3. */
  maxVisible?: number;
  onPressItem: (item: ToolImageThumbnailItem, index: number) => void;
  overflowAccessibilityLabel?: (remainingCount: number) => string;
  testID?: string;
};

/**
 * Compact trailing thumbnail strip for collapsed tool-activity rows when tool calls read or
 * generate images. Sits beside the row disclosure trigger rather than nested inside it.
 */
export function ToolImageThumbnailStrip({
  items,
  maxVisible = DEFAULT_MAX_VISIBLE,
  onPressItem,
  overflowAccessibilityLabel,
  testID = 'tool-image-thumbnail-strip',
}: ToolImageThumbnailStripProps) {
  if (items.length === 0) return null;

  const limit = Math.max(1, maxVisible);
  const visible = items.slice(0, limit);
  const overflowCount = Math.max(0, items.length - visible.length);

  return (
    <BackgroundPressExclusion>
      <View className="flex-row items-center gap-1" testID={testID}>
        {visible.map((item, index) => (
          <TactilePressable
            key={item.id}
            accessibilityLabel={item.accessibilityLabel}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onPressItem(item, index)}
            testID={`${testID}-item-${index}`}
          >
            <View className="size-6 overflow-hidden rounded-md border border-border bg-secondary">
              {item.uri ? (
                <Image
                  accessible={false}
                  cachePolicy="memory-disk"
                  className="size-full"
                  contentFit="cover"
                  source={item.uri}
                />
              ) : null}
            </View>
          </TactilePressable>
        ))}
        {overflowCount > 0 ? (
          <TactilePressable
            accessibilityLabel={overflowAccessibilityLabel?.(overflowCount) ?? `+${overflowCount}`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              const target = items[limit];
              if (target) onPressItem(target, limit);
            }}
            testID={`${testID}-overflow`}
          >
            <View className="h-6 min-w-6 items-center justify-center rounded-md border border-border bg-secondary px-1">
              <Text
                className="font-medium text-muted-foreground text-xs tabular-nums"
                numberOfLines={1}
              >
                +{overflowCount}
              </Text>
            </View>
          </TactilePressable>
        ) : null}
      </View>
    </BackgroundPressExclusion>
  );
}
