import { LegendList } from '@legendapp/list/react-native';
import { Image, type ImageProps } from '@ui/components/image';
import { Spinner } from '@ui/components/loading/spinner';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { layoutSpacing } from '@ui/layout/spacing';
import { type ReactNode, useRef } from 'react';
import { View, type ViewInstance } from 'react-native';

import { GalleryHeader } from '../header';

export type GalleryOrigin = { width: number; height: number; x: number; y: number };
type StripItem = { id: string; title: string; preview: ImageProps['source'] };
type OpenCard = (id: string, origin?: GalleryOrigin) => void;

const contentContainerStyle = { paddingHorizontal: layoutSpacing.pageGutter };

function StripSeparator() {
  return <View className="w-2" />;
}

function stripKey(item: StripItem) {
  return item.id;
}

export function GalleryStrip({
  title,
  action,
  items,
  wide,
  onOpen,
  getLabel,
  getTestID,
  testID,
  loadingLabel,
  error,
}: {
  title: string;
  action?: { label: string; onPress: () => void; testID?: string };
  items?: readonly StripItem[];
  wide: boolean;
  onOpen: OpenCard;
  getLabel: (item: StripItem) => string;
  getTestID?: (item: StripItem) => string;
  testID?: string;
  loadingLabel?: string;
  error?: ReactNode;
}) {
  const cardWidth = wide ? 132 : 100;
  const cardHeight = wide ? 176 : 134;

  return (
    <ContentStack gap="item">
      <GalleryHeader title={title} action={action} />
      {items ? (
        <LegendList
          contentContainerStyle={contentContainerStyle}
          data={items}
          estimatedItemSize={cardWidth}
          extraData={cardWidth}
          horizontal
          ItemSeparatorComponent={StripSeparator}
          keyExtractor={stripKey}
          recycleItems={false}
          renderItem={({ item }) => (
            <StripCard
              cardHeight={cardHeight}
              cardWidth={cardWidth}
              onOpen={onOpen}
              label={getLabel(item)}
              testID={getTestID?.(item)}
              item={item}
            />
          )}
          showsHorizontalScrollIndicator={false}
          testID={testID}
        />
      ) : loadingLabel ? (
        <View className="items-center justify-center" style={{ height: cardHeight }}>
          <Spinner accessibilityLabel={loadingLabel} accessibilityRole="progressbar" />
        </View>
      ) : (
        <View className="px-4 py-2">{error}</View>
      )}
    </ContentStack>
  );
}

function StripCard({
  cardHeight,
  cardWidth,
  onOpen,
  label,
  testID,
  item,
}: {
  cardHeight: number;
  cardWidth: number;
  onOpen: OpenCard;
  label: string;
  testID?: string;
  item: StripItem;
}) {
  const imageRef = useRef<ViewInstance>(null);
  const open = () => {
    const image = imageRef.current;
    if (!image) {
      onOpen(item.id);
      return;
    }
    // The stage grows the card out of where it sits now.
    image.measureInWindow((x, y, width, height) => {
      onOpen(item.id, { height, width, x, y });
    });
  };

  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="active:opacity-75"
      contentClassName="gap-1.5"
      onPress={open}
      style={{ width: cardWidth }}
      testID={testID}
    >
      <View
        className="overflow-hidden rounded-xl border border-border-subtle bg-secondary"
        ref={imageRef}
        style={{ height: cardHeight }}
      >
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          source={item.preview}
          className="size-full"
        />
      </View>
      <Typography.Compact emphasis="medium" numberOfLines={1}>
        {item.title}
      </Typography.Compact>
    </TactilePressable>
  );
}
