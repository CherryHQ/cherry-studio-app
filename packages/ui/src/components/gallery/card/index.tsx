import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { Button } from '@ui/components/button';
import { ActionMenu, type MenuItem } from '@ui/components/menu';
import { SelectionIndicator } from '@ui/components/selection-indicator';
import { Typography } from '@ui/components/typography';
import { haptics } from '@ui/haptics';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { Pressable, Text, View } from 'react-native';

import { Mosaic, type GalleryCell } from '../mosaic';

export type GalleryCardProps = {
  title: string;
  meta: string;
  selectLabel: string;
  menuLabel: string;
  items: readonly MenuItem[];
  active: boolean;
  cells: readonly GalleryCell[];
  moreCount: number;
  testID?: string;
  /** Undefined when browsing. */
  selected?: boolean;
  onSelect(): void;
  onPress(): void;
};

export function GalleryCard({
  metrics,
  card,
}: {
  metrics: { wide: boolean; width: number; height: number };
  card: GalleryCardProps;
}) {
  const { title, meta, selected, onSelect, onPress, items } = card;
  const editing = selected !== undefined;
  return (
    <Pressable
      accessibilityActions={editing ? undefined : [{ name: 'select', label: card.selectLabel }]}
      accessibilityLabel={`${title}, ${meta}`}
      accessibilityRole={editing ? 'checkbox' : 'button'}
      accessibilityState={editing ? { checked: selected } : undefined}
      className="gap-2 active:opacity-75"
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'select' && !editing) {
          onSelect();
        }
      }}
      onLongPress={
        editing
          ? undefined
          : () => {
              haptics.light();
              onSelect();
            }
      }
      onPress={onPress}
      testID={card.testID}
    >
      <View>
        <Mosaic
          active={card.active}
          cells={card.cells}
          height={metrics.height}
          moreCount={card.moreCount}
          width={metrics.width}
        />
        {editing ? (
          <View className="absolute top-3 right-3">
            <SelectionIndicator selected={selected} variant="overlay" />
          </View>
        ) : null}
      </View>
      <ContentStack gap="detail">
        <Inline gap="compact">
          <Text
            className={
              metrics.wide
                ? 'min-w-0 flex-1 font-semibold text-foreground text-lg'
                : 'min-w-0 flex-1 font-medium text-foreground text-base'
            }
            numberOfLines={1}
          >
            {title}
          </Text>
          {!editing ? (
            <ActionMenu items={items}>
              <Button
                accessibilityLabel={card.menuLabel}
                icon={<EllipsisIcon size={18} />}
                size="xs"
                variant="ghost"
              />
            </ActionMenu>
          ) : null}
        </Inline>
        <Typography.Caption numberOfLines={1}>{meta}</Typography.Caption>
      </ContentStack>
    </Pressable>
  );
}
