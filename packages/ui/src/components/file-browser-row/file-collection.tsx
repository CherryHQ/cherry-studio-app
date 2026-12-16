import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { CONTENT_WIDTH_CLASSES } from '../../layout/content-width';
import { layoutSpacing } from '../../layout/spacing';
import { Button } from '../button';
import { Chip } from '../chip';
import { FilePlaceholder } from '../file-preview/components/file-placeholder';
import { ActionMenu, ContextMenu, type MenuItem } from '../menu';
import { FileBrowserRow, FileBrowserRowBody, type FileBrowserRowProps } from './file-browser-row';
import { CollectionList } from './file-lists';

function Frame({
  children,
  topInset,
  surface,
}: {
  children: ReactNode;
  topInset: number;
  surface?: 'background';
}) {
  const { left, right } = useSafeAreaInsets();
  return (
    <View
      className={surface === 'background' ? 'flex-1 bg-background' : 'flex-1'}
      style={{ paddingLeft: left, paddingRight: right, paddingTop: topInset }}
    >
      {children}
    </View>
  );
}

function Header({ children }: { children: ReactNode }) {
  return <View className="gap-4 px-4 pt-2 pb-4">{children}</View>;
}

function Filters<T extends string>({
  accessibilityLabel,
  items,
  value,
  onValueChange,
}: {
  accessibilityLabel: string;
  items: readonly { label: string; value: T; testID?: string }[];
  value: T;
  onValueChange: (value: T) => void;
}) {
  return (
    <ScrollView
      accessibilityLabel={accessibilityLabel}
      horizontal
      showsHorizontalScrollIndicator={false}
    >
      <Inline gap="tight">
        {items.map((item) => {
          const selected = item.value === value;
          return (
            <Chip.Selectable
              accessibilityRole="radio"
              className={selected ? 'border-transparent' : 'border-transparent bg-transparent'}
              hitSlop={6}
              key={item.value}
              onSelectedChange={() => onValueChange(item.value)}
              selected={selected}
              testID={item.testID}
            >
              <Chip.Label className={selected ? 'text-foreground' : 'text-muted-foreground'}>
                {item.label}
              </Chip.Label>
            </Chip.Selectable>
          );
        })}
      </Inline>
    </ScrollView>
  );
}

export type FileCollectionEntryProps = FileBrowserRowProps & {
  menuItems: readonly MenuItem[];
  manageLabel: string;
  manageTestID?: string;
  /** Only files opened alongside the collection own a persistent highlight. */
  active?: boolean;
};

function Entry({
  active,
  manageLabel,
  manageTestID,
  menuItems,
  ...props
}: FileCollectionEntryProps) {
  const row = <FileBrowserRow {...props} />;
  return (
    <Inline gap="compact">
      <ContentStack size="remaining">
        <ContextMenu items={menuItems}>
          {active === undefined ? (
            row
          ) : (
            <View
              className={
                active ? 'bg-secondary-active -mx-2 rounded-2xl border-continuous px-2' : undefined
              }
            >
              {row}
            </View>
          )}
        </ContextMenu>
      </ContentStack>
      {menuItems.length > 0 ? (
        <ActionMenu items={menuItems}>
          <Button
            accessibilityLabel={manageLabel}
            hitSlop={6}
            icon={<EllipsisIcon />}
            size="sm"
            testID={manageTestID}
            variant="ghost"
          />
        </ActionMenu>
      ) : null}
    </Inline>
  );
}

function Feedback({ children, footer = false }: { children: ReactNode; footer?: boolean }) {
  if (footer) return <View className="px-6 py-4">{children}</View>;
  return (
    <View className="grow">
      <View className="min-h-48 flex-1 justify-center px-6 pb-24">{children}</View>
    </View>
  );
}

function Loading({ footer = false, testID }: { footer?: boolean; testID?: string }) {
  return footer ? (
    <FilePlaceholder.List testID={testID} count={2} />
  ) : (
    <View className="grow">
      <FilePlaceholder.List testID={testID} count={6} />
    </View>
  );
}

function DirectoryHeader({ children, progress }: { children: ReactNode; progress?: boolean }) {
  return progress ? (
    <View
      className={`${CONTENT_WIDTH_CLASSES.wide} self-center gap-2 px-4 pb-4`}
      accessibilityLiveRegion="polite"
    >
      {children}
    </View>
  ) : (
    <View className={`${CONTENT_WIDTH_CLASSES.wide} self-center gap-1 px-4 pt-2 pb-4`}>
      {children}
    </View>
  );
}

function Directory({ children, testID }: { children: ReactNode; testID?: string }) {
  const { bottom } = useSafeAreaInsets();
  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName={`${CONTENT_WIDTH_CLASSES.wide} grow self-center px-4`}
      contentContainerStyle={{ paddingBottom: bottom + layoutSpacing.pageGutter }}
      showsVerticalScrollIndicator={false}
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}

function DirectoryFooter({ children }: { children: ReactNode }) {
  return typeof children === 'string' ? (
    <Text className="pt-4 text-sm text-muted-foreground">{children}</Text>
  ) : (
    <View className="pt-4">{children}</View>
  );
}

export const FileCollection = Object.assign(Frame, {
  Directory,
  DirectoryHeader,
  DirectoryFooter,
  Header,
  Filters,
  List: CollectionList,
  Entry,
  Result: FileBrowserRowBody,
  Feedback,
  Loading,
});
