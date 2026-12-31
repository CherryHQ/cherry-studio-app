import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { Button } from '@ui/components/button';
import { Chip } from '@ui/components/chip';
import { FilePlaceholder } from '@ui/components/file-preview/components/file-placeholder';
import { ActionMenu, ContextMenu, type MenuItem } from '@ui/components/menu';
import { useScrollInteraction } from '@ui/components/scroll-interaction/scroll-interaction-context';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { CONTENT_WIDTH_CLASSES } from '@ui/layout/content-width';
import { layoutSpacing } from '@ui/layout/spacing';
import { type ReactNode, use, useCallback, useMemo, useRef } from 'react';
import {
  type AccessibilityActionEvent,
  type AccessibilityActionInfo,
  Platform,
  ScrollView,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import {
  GestureDetector,
  GestureStateManager,
  type LongPressGestureEvent,
  useLongPressGesture,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  FileCollectionMenuContext,
  type FileCollectionMenuContextValue,
  FileCollectionMenuHost,
} from '../file-collection-menu-context';
import { CollectionList } from '../file-lists';
import { FileBrowserRow, type FileBrowserRowProps } from '../row';

const EMPTY_MENU_ITEMS: readonly MenuItem[] = [];
const EMPTY_ACCESSIBILITY_ACTIONS: readonly AccessibilityActionInfo[] = [];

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
  menuTargetKey?: string;
  menuAccessibilityActions?: readonly AccessibilityActionInfo[];
  manageLabel: string;
  manageTestID?: string;
  /** Only files opened alongside the collection own a persistent highlight. */
  active?: boolean;
};

function HostedAndroidEntry({
  accessibilityActions,
  active,
  canOpenMenu,
  manageLabel,
  manageTestID,
  menuAccessibilityActions,
  menuHost,
  menuTargetKey,
  onAccessibilityAction,
  ...props
}: Omit<FileCollectionEntryProps, 'getMenuItems' | 'hasMenu' | 'menuItems' | 'menuTargetKey'> & {
  canOpenMenu: boolean;
  menuHost: FileCollectionMenuContextValue;
  menuTargetKey: string;
}) {
  const rowRef = useRef<ViewInstance | null>(null);
  const manageRef = useRef<ViewInstance | null>(null);
  const scrollInteraction = useScrollInteraction();

  const handleLongPress = useCallback(
    ({ absoluteX, absoluteY }: LongPressGestureEvent) => {
      if (!scrollInteraction?.isRecognitionBlocked()) {
        menuHost.open(
          menuTargetKey,
          { height: 0, pageX: absoluteX, pageY: absoluteY, width: 0 },
          rowRef.current,
        );
      }
    },
    [menuHost, menuTargetKey, scrollInteraction],
  );

  const longPress = useLongPressGesture({
    disableReanimated: true,
    enabled: canOpenMenu && menuHost.longPressConfig !== null,
    maxDistance: menuHost.longPressConfig?.maxDistance,
    minDuration: menuHost.longPressConfig?.minDuration,
    onTouchesDown: ({ handlerTag, numberOfTouches }) => {
      if (scrollInteraction?.shouldBlockTouchDown(numberOfTouches))
        GestureStateManager.fail(handlerTag);
    },
    onActivate: handleLongPress,
  });

  const handleManagePress = useCallback(() => {
    manageRef.current?.measureInWindow((pageX, pageY, width, height) => {
      menuHost.open(menuTargetKey, { height, pageX, pageY, width }, manageRef.current);
    });
  }, [menuHost, menuTargetKey]);

  const mergedAccessibilityActions = useMemo(() => {
    const baseActions = accessibilityActions ?? EMPTY_ACCESSIBILITY_ACTIONS;
    if (!canOpenMenu || !menuAccessibilityActions?.length) {
      return baseActions;
    }
    const menuActionNames = new Set(menuAccessibilityActions.map((action) => action.name));
    return [
      ...baseActions.filter((action) => !menuActionNames.has(action.name)),
      ...menuAccessibilityActions,
    ];
  }, [accessibilityActions, canOpenMenu, menuAccessibilityActions]);

  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const actionName = event.nativeEvent.actionName;
      if (canOpenMenu) {
        const matched = menuHost
          .resolveItems(menuTargetKey)
          .find((item) => !item.disabled && item.id === actionName);
        if (matched) {
          matched.onPress();
          return;
        }
        if (menuAccessibilityActions?.some((action) => action.name === actionName)) {
          return;
        }
      }
      onAccessibilityAction?.(event);
    },
    [canOpenMenu, menuAccessibilityActions, menuHost, menuTargetKey, onAccessibilityAction],
  );

  return (
    <Inline gap="compact">
      <ContentStack size="remaining">
        <GestureDetector gesture={longPress}>
          <FileBrowserRow
            {...props}
            accessibilityActions={mergedAccessibilityActions}
            active={active}
            collapsable={false}
            onAccessibilityAction={handleAccessibilityAction}
            ref={rowRef}
          />
        </GestureDetector>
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

function Entry({
  active,
  getMenuItems,
  hasMenu,
  manageLabel,
  manageTestID,
  menuAccessibilityActions,
  menuItems,
  menuTargetKey,
  ...props
}: FileCollectionEntryProps) {
  const menuHost = use(FileCollectionMenuContext);
  const canOpenMenu = hasMenu ?? (menuItems ? menuItems.length > 0 : false);

  if (Platform.OS === 'android' && menuHost !== null && menuTargetKey !== undefined) {
    return (
      <HostedAndroidEntry
        {...props}
        active={active}
        canOpenMenu={canOpenMenu}
        manageLabel={manageLabel}
        manageTestID={manageTestID}
        menuAccessibilityActions={menuAccessibilityActions}
        menuHost={menuHost}
        menuTargetKey={menuTargetKey}
      />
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
