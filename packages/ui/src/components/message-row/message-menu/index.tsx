import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import TextCursorInputIcon from '@cherrystudio/app-icons/icons/text-cursor-input';
import {
  createContext,
  type PropsWithChildren,
  type ReactNode,
  use,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Platform,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import {
  GestureDetector,
  GestureStateManager,
  useLongPressGesture,
} from 'react-native-gesture-handler';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { pressSurface } from '../../../utils/press-surface';
import {
  ContextMenuExclusionContext,
  useContextMenuTouch,
} from '../../menu/context-menu/context-menu-exclusion';
import { ContextMenuGestureContext } from '../../menu/context-menu/context-menu-trigger';
import {
  type AndroidLongPressConfig,
  AndroidLongPressConfigProbe,
} from '../../menu/context-menu/long-press-config-probe';
import { menuRestingScale, popoverCloseMotion, popoverOpenMotion } from '../../menu/menu-motion';
import { KeyboardMenuOverlay } from '../../menu/menu-overlay';
import { MenuRow } from '../../menu/menu-row';
import { MenuSurface } from '../../menu/menu-surface';
import type { MenuAnchor, MenuItem } from '../../menu/menu.types';
import { useMenuMotion } from '../../menu/use-menu-motion';
import { useMenuState } from '../../menu/use-menu-state';
import { useNavigationOverlay } from '../../portal/overlay-navigation';
import { useScrollInteraction } from '../../scroll-interaction/scroll-interaction-context';
import { getMessageMenuLayout } from '../message-menu-layout';
import { MessageSelectionContext, MessageText, useMessageSelection } from '../message-selection';

type TranscriptBounds = { topInset: number; bottomInset?: SharedValue<number> };
const MenuEnvironment = createContext<TranscriptBounds & { config?: AndroidLongPressConfig }>({
  topInset: 0,
});

function Provider({
  children,
  enabled,
  topInset,
  bottomInset,
}: PropsWithChildren<TranscriptBounds & { enabled: boolean }>) {
  const [config, setConfig] = useState<AndroidLongPressConfig>();
  const environment = useMemo(
    () => ({ config, topInset, bottomInset }),
    [config, topInset, bottomInset],
  );
  return (
    <MenuEnvironment value={environment}>
      {enabled ? <AndroidLongPressConfigProbe onMeasure={setConfig} /> : null}
      {children}
    </MenuEnvironment>
  );
}

type MessageBounds = MenuAnchor & { topInset: number; bottomInset: number };

const ActiveMenu = createContext<{
  anchor: MenuAnchor;
  message?: MessageBounds;
  isOpen: boolean;
  close: (action?: () => void) => void;
  finishClose: () => void;
  selectText: () => void;
} | null>(null);

/** A kept-alive screen must release native handles before navigating away. */
function SelectionDismissal({ dismiss }: { dismiss: () => void }) {
  useNavigationOverlay(true, dismiss);
  return null;
}

/** Only the pressed row mounts its actions, keyboard observer and overlay. */
function Root({
  children,
  label,
  menu,
  selectOnLongPress = false,
  testID,
}: PropsWithChildren<{
  label: string;
  menu: ReactNode;
  selectOnLongPress?: boolean;
  testID: string;
}>) {
  const trigger = useRef<ViewInstance>(null);
  const { config, topInset, bottomInset } = use(MenuEnvironment);
  const scroll = useScrollInteraction();
  const touch = useContextMenuTouch();
  const { anchor, isOpen, open, close, finishClose } = useMenuState(trigger);
  const [message, setMessage] = useState<MessageBounds>();
  const { active, context, start } = useMessageSelection();
  const enabled = selectOnLongPress || !!menu;
  const menuState = useMemo(
    () =>
      anchor && { anchor, message, close, finishClose, isOpen, selectText: () => start(anchor) },
    [anchor, message, close, finishClose, isOpen, start],
  );
  const show = (point?: { absoluteX: number; absoluteY: number }) => {
    const view = trigger.current;
    if (!view) return;
    view.measureInWindow((x, y, width, height) => {
      if (view !== trigger.current || !height) return;
      const press = {
        pageX: point?.absoluteX ?? x + width / 2,
        pageY: point?.absoluteY ?? y + height / 2,
        width: 0,
        height: 0,
      };
      if (selectOnLongPress) {
        start(press);
        return;
      }
      // The dock already tracks keyboard lift. Sample it once, never move or subscribe to it.
      setMessage({
        pageX: x,
        pageY: y,
        width,
        height,
        topInset,
        bottomInset: bottomInset?.get() ?? 0,
      });
      open(press);
    });
  };
  const longPress = useLongPressGesture({
    disableReanimated: true,
    enabled:
      enabled && !active && !touch.isTouchExcluded && (Platform.OS !== 'android' || !!config),
    maxDistance: config?.maxDistance,
    minDuration: config?.minDuration,
    onTouchesDown: ({ handlerTag, numberOfTouches }) => {
      if (scroll?.shouldBlockTouchDown(numberOfTouches)) GestureStateManager.fail(handlerTag);
    },
    onActivate: ({ absoluteX, absoluteY }) => {
      if (!scroll?.isRecognitionBlocked() && !touch.interaction.isRecognitionBlocked()) {
        show({ absoluteX, absoluteY });
      }
    },
  });

  return (
    <>
      <GestureDetector gesture={longPress}>
        <View
          collapsable={false}
          onTouchCancel={touch.onTouchCancel}
          onTouchEnd={touch.onTouchFinish}
          onTouchStart={touch.onTouchStart}
          ref={trigger}
          testID={testID}
        >
          <ContextMenuExclusionContext value={touch.excludeTouch}>
            <ContextMenuGestureContext value={longPress}>
              <MessageSelectionContext value={enabled ? context : null}>
                {children}
              </MessageSelectionContext>
            </ContextMenuGestureContext>
          </ContextMenuExclusionContext>
          {enabled ? (
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityActions={[{ name: 'activate' }]}
              onAccessibilityAction={() => show()}
              onAccessibilityTap={() => show()}
              className="absolute bottom-0 right-0 size-11"
              pointerEvents="none"
            />
          ) : null}
        </View>
      </GestureDetector>
      {active ? <SelectionDismissal dismiss={() => start(null)} /> : null}
      {menuState && menu ? <ActiveMenu value={menuState}>{menu}</ActiveMenu> : null}
    </>
  );
}

export type MessageMenuItem = Omit<MenuItem, 'icon'> & {
  icon?: ReactNode;
  testID?: string;
};

function Info(
  props: Pick<MessageMenuItem, 'label' | 'icon' | 'onPress' | 'testID'> & {
    accessibilityLabel?: string;
    accessibilityHint?: string;
  },
) {
  return <MenuRow variant="metadata" {...props} />;
}

const motion = { openMotion: popoverOpenMotion, closeMotion: popoverCloseMotion };

function Panel({
  header,
  items,
  manage,
  selectTextLabel,
  timestamp,
  testID,
  visibleCount,
}: {
  header?: ReactNode;
  items: readonly MessageMenuItem[];
  manage?: { label: string; onPress: () => void };
  selectTextLabel?: string;
  timestamp?: string;
  testID: string;
  visibleCount?: number;
}) {
  const active = use(ActiveMenu);
  if (!active) throw new Error('MessageMenu.Panel requires an active MessageMenu.');
  const { anchor, message, close, finishClose, isOpen, selectText } = active;
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const [headerHeight, setHeaderHeight] = useState(header ? 44 : 0);
  const [footerHeight, setFooterHeight] = useState(manage ? 44 : timestamp ? 34 : 0);
  const rows = [...items];
  if (selectTextLabel) {
    rows.splice(rows.findIndex(({ id }) => id === 'copy') + 1, 0, {
      id: 'select',
      icon: <TextCursorInputIcon className="size-5 text-foreground" />,
      label: selectTextLabel,
      onPress: selectText,
      testID: 'message-select-text',
    });
  }
  const { opensAbove, ...layout } = getMessageMenuLayout({
    anchor,
    message,
    width,
    height,
    insets,
    keyboardHeight,
    topInset: message?.topInset,
    bottomInset: message?.bottomInset,
    fontScale,
    fixedHeight: (headerHeight ? headerHeight + 1 : 0) + (footerHeight ? footerHeight + 1 : 0),
    rows: Math.min(rows.length, visibleCount ?? rows.length),
    preferredWidth: visibleCount ? 200 : 168,
  });
  const { progress, isVisible } = useMenuMotion(isOpen, true, motion);
  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: menuRestingScale + (1 - menuRestingScale) * progress.value }],
  }));

  return (
    <KeyboardMenuOverlay
      isOpen={isOpen}
      isVisible={isVisible}
      onClose={close}
      onClosed={finishClose}
      testID={testID}
    >
      <Animated.View
        role="menu"
        className="absolute"
        style={[layout, { transformOrigin: opensAbove ? 'right bottom' : 'right top' }, style]}
      >
        <MenuSurface
          style={{ maxHeight: layout.maxHeight }}
          contentStyle={{ padding: pressSurface.menu.insetPx, maxHeight: layout.maxHeight }}
        >
          {header ? (
            <View onLayout={({ nativeEvent }) => setHeaderHeight(nativeEvent.layout.height)}>
              {header}
            </View>
          ) : null}
          {header && headerHeight > 0 ? <View className="mx-3 h-px bg-border" /> : null}
          <ScrollView
            className="shrink"
            bounces={false}
            keyboardShouldPersistTaps="always"
            showsVerticalScrollIndicator
            persistentScrollbar
            testID={testID + '-items'}
          >
            {rows.map(({ id, label, icon, onPress, disabled, destructive, testID: itemID }) => (
              <MenuRow
                key={id}
                variant="message"
                label={label}
                icon={icon}
                disabled={disabled}
                destructive={destructive}
                onPress={onPress}
                testID={itemID}
              />
            ))}
          </ScrollView>
          {manage || timestamp ? (
            <>
              <View className="mx-3 h-px bg-border" />
              <View onLayout={({ nativeEvent }) => setFooterHeight(nativeEvent.layout.height)}>
                {manage ? (
                  <MenuRow
                    variant="message"
                    icon={<SlidersHorizontalIcon className="size-5 text-foreground" />}
                    label={manage.label}
                    onPress={manage.onPress}
                    testID="assistant-message-manage"
                  />
                ) : (
                  <Text className="px-3 py-2 text-center text-xs text-muted-foreground">
                    {timestamp}
                  </Text>
                )}
              </View>
            </>
          ) : null}
        </MenuSurface>
      </Animated.View>
    </KeyboardMenuOverlay>
  );
}

export const MessageMenu = Object.assign(Root, { Info, Panel, Provider, Text: MessageText });
