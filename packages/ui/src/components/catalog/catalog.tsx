import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { LegendList } from '@legendapp/list/react-native';
import { type ComponentType, type ReactElement, type ReactNode, useCallback, useMemo } from 'react';
import { ScrollView, type ScrollViewProps, Platform, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { ColumnGrid } from '../../layout/column-grid';
import { ContentStack } from '../../layout/content-stack';
import { CONTENT_WIDTH_CLASSES } from '../../layout/content-width';
import { PageContainer } from '../../layout/page-container';
import { useReadingWidthConstrained } from '../../layout/reading-frame';
import { layoutSpacing } from '../../layout/spacing';
import { cn } from '../../utils';
import { Button } from '../button';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Library, LibraryItem } from './library';

export type CatalogEntryProps = {
  description?: string;
  icon: ReactNode;
  isCard: boolean;
  onPress: () => void;
  testID?: string;
  title: string;
};

function Entry({ description, icon, isCard, onPress, testID, title }: CatalogEntryProps) {
  return (
    <TactilePressable
      accessibilityHint={description}
      accessibilityLabel={title}
      accessibilityRole="link"
      className="active:opacity-80"
      contentClassName={
        isCard
          ? 'bg-card border-border-subtle flex-row items-center gap-3.5 rounded-2xl border px-3.5 py-3'
          : 'flex-row items-center gap-4 py-3'
      }
      onPress={onPress}
      testID={testID}
    >
      {icon}
      <ContentStack gap="tight" size="remaining">
        <Typography.Body emphasis="medium" numberOfLines={1}>
          {title}
        </Typography.Body>
        {description ? (
          <Typography.Description numberOfLines={2}>{description}</Typography.Description>
        ) : null}
      </ContentStack>
    </TactilePressable>
  );
}

export type CatalogMarkProps =
  | { icon: ComponentType<{ className?: string }>; name?: never; emoji?: never; size?: never }
  | { icon?: never; name: string; emoji?: string; size?: 'default' | 'large' };

function Mark({ emoji, icon: Icon, name, size }: CatalogMarkProps) {
  const large = size === 'large';
  const glyph = emoji?.trim();
  return (
    <View
      accessibilityElementsHidden
      className={cn(
        'shrink-0 items-center justify-center border-continuous',
        large ? 'size-20 rounded-3xl' : 'size-12 rounded-2xl',
        Icon ? 'bg-secondary' : 'bg-card',
      )}
      importantForAccessibility="no-hide-descendants"
    >
      {Icon ? (
        <Icon className="size-5 text-muted-foreground" />
      ) : (
        <Text
          className={
            glyph
              ? large
                ? 'text-4xl'
                : 'text-2xl'
              : cn(large ? 'text-3xl' : 'text-xl', 'font-medium text-foreground')
          }
        >
          {glyph || Array.from(name.trim())[0]?.toLocaleUpperCase()}
        </Text>
      )}
    </View>
  );
}

type EntryKey = { key: string };
type Collection<T extends EntryKey> = {
  entries: readonly T[];
  renderEntry: (entry: T, isCard: boolean) => ReactElement;
  testID?: string;
};

export type CatalogPreviewProps<T extends EntryKey> = Collection<T> & {
  title: string;
  hasNextPage?: boolean;
  onOpen: () => void;
  state?: ReactNode;
};

function Preview<T extends EntryKey>({
  entries,
  hasNextPage,
  onOpen,
  renderEntry,
  state,
  testID,
  title,
}: CatalogPreviewProps<T>) {
  const wide = useReadingWidthConstrained();
  const columns = wide ? 2 : 1;
  const preview = entries.slice(0, 3 * columns);
  const heading = (
    <Typography.Description accessibilityRole="header" emphasis="medium" fit="shrink">
      {title}
    </Typography.Description>
  );
  return (
    <PageContainer
      className={wide ? 'gap-2' : 'gap-1'}
      gutter={wide ? 'default' : 'none'}
      maxWidth={wide ? 'gallery' : undefined}
      testID={testID}
    >
      {preview.length < entries.length || hasNextPage ? (
        <TactilePressable
          accessibilityLabel={title}
          accessibilityRole="button"
          className="self-start active:opacity-60"
          contentClassName={
            wide ? 'flex-row items-center gap-1 py-2' : 'flex-row items-center gap-1 px-4 py-2'
          }
          hitSlop={8}
          onPress={onOpen}
          testID={testID ? `${testID}-open` : undefined}
        >
          {heading}
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
        </TactilePressable>
      ) : (
        <View className={wide ? 'py-2' : 'px-4 py-2'}>{heading}</View>
      )}
      <ColumnGrid
        empty={<View className="px-8 py-6">{state}</View>}
        columns={columns}
        gap={wide ? 'item' : undefined}
        rowGap={wide ? 'control' : undefined}
      >
        {preview.map((entry) => (
          <View className={wide ? undefined : 'px-4'} key={entry.key}>
            {renderEntry(entry, wide)}
          </View>
        ))}
      </ColumnGrid>
    </PageContainer>
  );
}

export type CatalogListProps<T extends EntryKey> = Collection<T> & {
  alwaysBounceVertical?: boolean;
  bottomClearance: number;
  contentInsetAdjustmentBehavior?: ScrollViewProps['contentInsetAdjustmentBehavior'];
  empty: ReactElement;
  footer?: ReactElement | null;
  header?: ReactElement | null;
  onEndReached?: () => void;
};

function keyOf(entry: EntryKey) {
  return entry.key;
}

function List<T extends EntryKey>({
  alwaysBounceVertical = false,
  bottomClearance,
  contentInsetAdjustmentBehavior = 'never',
  empty,
  entries,
  footer,
  header,
  onEndReached,
  renderEntry,
  testID,
}: CatalogListProps<T>) {
  const { bottom } = useSafeAreaInsets();
  const wide = useReadingWidthConstrained();
  const columns = wide ? 2 : 1;
  const listStyle = useResolveClassNames(
    wide ? `${CONTENT_WIDTH_CLASSES.gallery} flex-1 self-center` : 'flex-1',
  );
  // Match `Catalog.Browse` top padding (`pt-2`) and avoid extra horizontal padding so headers stay aligned.
  const contentStyle = useResolveClassNames('pt-2');
  const safeBottom =
    Platform.OS === 'ios' && contentInsetAdjustmentBehavior === 'automatic' ? 0 : bottom;
  const insets = useMemo(
    () => ({
      ...contentStyle,
      paddingBottom: safeBottom + bottomClearance + layoutSpacing.listBottomPadding,
    }),
    [bottomClearance, contentStyle, safeBottom],
  );
  const renderItem = useCallback(
    ({ index, item }: { index: number; item: T }) => (
      <View className={wide ? (index % 2 === 0 ? 'py-1.5 pr-2 pl-4' : 'py-1.5 pr-4 pl-2') : 'px-4'}>
        {renderEntry(item, wide)}
      </View>
    ),
    [renderEntry, wide],
  );
  return (
    <LegendList
      key={columns}
      alwaysBounceVertical={alwaysBounceVertical}
      contentContainerStyle={insets}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      data={entries}
      estimatedItemSize={72}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      keyExtractor={keyOf}
      ListEmptyComponent={<View className="px-8 py-16">{empty}</View>}
      ListFooterComponent={footer ?? undefined}
      ListHeaderComponent={header ?? undefined}
      maintainVisibleContentPosition={false}
      numColumns={columns}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      recycleItems
      renderItem={renderItem}
      showsVerticalScrollIndicator={false}
      style={listStyle}
      testID={testID}
    />
  );
}

export type CatalogBrowseProps = {
  alwaysBounceVertical?: boolean;
  bottomClearance: number;
  children: ReactNode;
  contentInsetAdjustmentBehavior?: ScrollViewProps['contentInsetAdjustmentBehavior'];
  header?: ReactNode;
  empty?: ReactNode;
  testID?: string;
};

function Browse({
  alwaysBounceVertical = false,
  bottomClearance,
  children,
  contentInsetAdjustmentBehavior = 'never',
  empty,
  header,
  testID,
}: CatalogBrowseProps) {
  const { bottom } = useSafeAreaInsets();
  const safeBottom =
    Platform.OS === 'ios' && contentInsetAdjustmentBehavior === 'automatic' ? 0 : bottom;
  return (
    <ScrollView
      alwaysBounceVertical={alwaysBounceVertical}
      className="flex-1"
      contentContainerClassName="gap-4 pt-2"
      contentContainerStyle={{
        paddingBottom: safeBottom + bottomClearance + layoutSpacing.listBottomPadding,
      }}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      testID={testID}
    >
      {header}
      {empty ? <View className="px-8 py-10">{empty}</View> : null}
      {children}
    </ScrollView>
  );
}

function Heading({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" className="px-4 text-base font-medium text-muted-foreground">
      {children}
    </Text>
  );
}

function Controls({ children }: { children: ReactNode }) {
  return <View className="px-4 pt-2 pb-2">{children}</View>;
}

function Pagination({ children, loading }: { children: ReactNode; loading?: boolean }) {
  return <View className={loading ? 'items-center py-6' : 'items-center py-4'}>{children}</View>;
}

function Retry({
  children,
  label,
  onPress,
}: {
  children: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <View className="flex-row items-center gap-2 px-4 pb-2">
      <Typography.Caption fit="remaining">{children}</Typography.Caption>
      <Button onPress={onPress} size="inline" variant="ghost">
        {label}
      </Button>
    </View>
  );
}

function Details({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <ScrollView
      alwaysBounceVertical={false}
      className="flex-1"
      contentContainerClassName="gap-8 px-4 pt-6 pb-8"
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}

function Result({ title, description }: { title: string; description?: string }) {
  return (
    <View className="gap-0.5 py-3">
      <Typography.Body>{title}</Typography.Body>
      <Typography.Description numberOfLines={2}>{description}</Typography.Description>
    </View>
  );
}

function Issue({
  title,
  subject,
  description,
}: {
  title: string;
  subject?: string;
  description?: string;
}) {
  return (
    <View className="gap-0.5 border-t border-border-subtle pt-3">
      <Typography.Compact emphasis="medium">{title}</Typography.Compact>
      {subject ? (
        <Typography.Caption format="code" selectable>
          {subject}
        </Typography.Caption>
      ) : null}
      {description ? <Typography.Caption>{description}</Typography.Caption> : null}
    </View>
  );
}

export const Catalog = {
  Browse,
  Controls,
  Details,
  Entry,
  Heading,
  Issue,
  Library,
  LibraryItem,
  List,
  Mark,
  Pagination,
  Preview,
  Result,
  Retry,
};
