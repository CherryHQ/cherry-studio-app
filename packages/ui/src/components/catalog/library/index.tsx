import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Inline } from '@ui/layout/content-stack';
import { PageContainer } from '@ui/layout/page-container';
import type { ReactElement, ReactNode } from 'react';
import { Text, View } from 'react-native';

export type CatalogLibraryProps = {
  items: readonly ReactElement[];
  onOpen: () => void;
  state: ReactNode;
  testID?: string;
  title: string;
};

export function Library({ items, onOpen, state, testID, title }: CatalogLibraryProps) {
  return (
    <PageContainer className="gap-2" maxWidth="gallery" testID={testID}>
      <TactilePressable
        accessibilityLabel={title}
        accessibilityRole="link"
        className="self-start active:opacity-60"
        contentClassName="min-h-11 flex-row items-center gap-1"
        onPress={onOpen}
        testID={testID ? `${testID}-open` : undefined}
      >
        <Typography.Body emphasis="medium" fit="shrink" tone="muted">
          {title}
        </Typography.Body>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </TactilePressable>
      {items.length ? (
        <Inline align="stretch" gap="item">
          {items}
        </Inline>
      ) : (
        <View className="min-h-8 justify-center">{state}</View>
      )}
    </PageContainer>
  );
}

export type CatalogLibraryItemProps = {
  children: ReactNode;
  name: string;
  onPress: () => void;
  testID?: string;
};

export function LibraryItem({ children, name, onPress, testID }: CatalogLibraryItemProps) {
  return (
    <TactilePressable
      accessibilityLabel={name}
      accessibilityRole="link"
      className="max-w-24 min-w-0 flex-1 rounded-xl active:bg-secondary"
      contentClassName="items-center gap-2 px-1 py-1"
      onPress={onPress}
      testID={testID}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {children}
      </View>
      <Text className="w-full text-center text-sm text-foreground" numberOfLines={2}>
        {name}
      </Text>
    </TactilePressable>
  );
}
