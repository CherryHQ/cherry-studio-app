import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { type ReactNode, use, useCallback, useRef } from 'react';
import {
  type GestureResponderEvent,
  Platform,
  ScrollView,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { CONTENT_WIDTH_CLASSES } from '../../layout/content-width';
import { layoutSpacing } from '../../layout/spacing';
import { Button } from '../button';
import { Chip } from '../chip';
import { FilePlaceholder } from '../file-preview/components/file-placeholder';
import { ActionMenu, ContextMenu, type MenuItem } from '../menu';
import { FileBrowserRow, type FileBrowserRowProps } from './file-browser-row';
import { FileCollectionMenuContext, FileCollectionMenuHost } from './file-collection-menu-context';
import { CollectionList } from './file-lists';

const EMPTY_MENU_ITEMS: readonly MenuItem[] = [];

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
      keyboardShouldPersistTaps="handled"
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
  menuItems?: readonly MenuItem[];
  getMenuItems?: () => readonly MenuItem[];
  hasMenu?: boolean;
  manageLabel: string;
  manageTestID?: string;
  /** Only files opened alongside the collection own a persistent highlight. */
  active?: boolean;
};

function Entry({
  active,
  getMenuItems,
  hasMenu,
  manageLabel,
  manageTestID,
  menuItems,
  ...props
}: FileCollectionEntryProps) {
  const menuHost = use(FileCollectionMenuContext);
  const manageRef = useRef<ViewInstance | null>(null);
  const useHostedMenu = Platform.OS === 'android' && menuHost !== null;
  const canOpenMenu = hasMenu ?? (menuItems ? menuItems.length > 0 : false);
  const resolveMenuItems = useCallback(
    () => menuItems ?? getMenuItems?.() ?? EMPTY_MENU_ITEMS,
    [getMenuItems, menuItems],
  );
  const handleLongPress = useCallback(
    (event: GestureResponderEvent) => {
      if (!menuHost) return;
      const { pageX, pageY } = event.nativeEvent;
      menuHost.open(resolveMenuItems, { height: 0, pageX, pageY, width: 0 });
    },
    [menuHost, resolveMenuItems],
  );
  const handleManagePress = useCallback(() => {
    if (!menuHost) return;
    manageRef.current?.measureInWindow((pageX, pageY, width, height) => {
      menuHost.open(resolveMenuItems, { height, pageX, pageY, width }, manageRef.current);
    });
  }, [menuHost, resolveMenuItems]);

  if (useHostedMenu) {
    return (
      <Inline gap="compact">
        <ContentStack size="remaining">
          <FileBrowserRow
            {...props}
            active={active}
            delayLongPress={400}
            onLongPress={canOpenMenu ? handleLongPress : undefined}
          />
        </ContentStack>
        {canOpenMenu ? (
          <Button
            accessibilityLabel={manageLabel}
            hitSlop={6}
            icon={<EllipsisIcon />}
            onPress={handleManagePress}
            ref={manageRef}
            size="sm"
            testID={manageTestID}
            variant="ghost"
          />
        ) : null}
      </Inline>
    );
  }

  const resolvedItems = menuItems ?? (hasMenu && getMenuItems ? getMenuItems() : EMPTY_MENU_ITEMS);
  return (
    <Inline gap="compact">
      <ContentStack size="remaining">
        <ContextMenu items={resolvedItems}>
          <FileBrowserRow {...props} active={active} />
        </ContextMenu>
      </ContentStack>
      {resolvedItems.length > 0 ? (
        <ActionMenu items={resolvedItems}>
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
  MenuHost: FileCollectionMenuHost,
  Entry,
  Feedback,
  Loading,
});
