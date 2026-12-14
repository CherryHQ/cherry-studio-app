import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { Chip } from '../chip';
import { FilePlaceholder } from '../file-preview/components/file-placeholder';
import { ActionMenu, ContextMenu, type MenuItem } from '../menu';
import { FileBrowserRow, type FileBrowserRowProps } from './file-browser-row';
import { CollectionList } from './file-lists';

function Frame({ children, topInset }: { children: ReactNode; topInset: number }) {
  const { left, right } = useSafeAreaInsets();
  return (
    <View
      className="flex-1"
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
            <View className={active ? 'bg-secondary-active -mx-2 rounded-2xl px-2' : undefined}>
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

export const FileCollection = Object.assign(Frame, {
  Header,
  Filters,
  List: CollectionList,
  Entry,
  Feedback,
  Loading,
});
