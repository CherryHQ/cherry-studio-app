import type { MenuItem } from '@ui/components/menu/menu.types';
import type { NativeCherryMenuRef } from '@ui/components/menu/use-native-menu';
import type { ReactNode } from 'react';
import {
  type AccessibilityActionEvent,
  Platform,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import type {
  GestureTouchEvent,
  LongPressGestureConfig,
  LongPressGestureEvent,
} from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileCollection } from '../file-collection';

const mockContextMenu = jest.fn(({ children }: { children?: ReactNode }) => children);
const mockActionMenu = jest.fn(({ children }: { children?: ReactNode }) => children);
const mockMenuContent = jest.fn((props: Record<string, unknown>) => (
  <View {...props} testID="hosted-menu-content" />
));
const mockFocusMenuTarget = jest.fn();
const mockFailGesture = jest.fn();
const mockGetLongPressMaxDistance = jest.fn(() => 16);
const mockGetLongPressMinDuration = jest.fn(() => 625);
const mockNativeMenuRef = {
  getLongPressMaxDistance: mockGetLongPressMaxDistance,
  getLongPressMinDuration: mockGetLongPressMinDuration,
} as unknown as NativeCherryMenuRef;

let mockLongPressGestures: { config: LongPressGestureConfig; handlerTag: number }[] = [];
let mockNextHandlerTag = 1;
let mockNativeMenuMountCount = 0;

jest.mock('@ui/components/menu', () => {
  const actual = jest.requireActual('@ui/components/menu/context-menu/long-press-config-probe');
  return {
    ActionMenu: (props: { children?: ReactNode }) => mockActionMenu(props),
    AndroidLongPressConfigProbe: actual.AndroidLongPressConfigProbe,
    ContextMenu: (props: { children?: ReactNode }) => mockContextMenu(props),
  };
});

jest.mock('@ui/components/menu/menu-content', () => ({
  MenuContent: (props: Record<string, unknown>) => mockMenuContent(props),
}));

jest.mock('@ui/components/menu/menu-focus', () => ({
  focusMenuTarget: (target: ViewInstance | null) => mockFocusMenuTarget(target),
}));

jest.mock('react-native-gesture-handler', () => ({
  useLongPressGesture: (config: LongPressGestureConfig) => {
    const React = jest.requireActual('react');
    const [handlerTag] = React.useState(() => mockNextHandlerTag++);
    const gesture = { config, handlerTag };
    mockLongPressGestures.push(gesture);
    return gesture;
  },
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  GestureStateManager: { fail: (handlerTag: number) => mockFailGesture(handlerTag) },
}));

jest.mock('react-native-nitro-modules', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  return {
    callback: (value: unknown) => value,
    getHostComponent:
      () =>
      ({
        children,
        hybridRef,
        ...props
      }: {
        children?: ReactNode;
        hybridRef?: (view: NativeCherryMenuRef) => void;
      }) => {
        React.useEffect(() => {
          mockNativeMenuMountCount += 1;
          hybridRef?.(mockNativeMenuRef);
        }, [hybridRef]);

        return React.createElement(
          NativeView,
          { ...props, mockComponent: 'native-menu-probe' },
          children,
        );
      },
  };
});

jest.mock('@legendapp/list/react-native', () => {
  const React = jest.requireActual('react');
  const { View: RNView } = jest.requireActual('react-native');
  return {
    LegendList: ({
      data,
      renderItem,
      onMomentumScrollBegin,
      onMomentumScrollEnd,
      onScrollBeginDrag,
      onScrollEndDrag,
      onTouchCancel,
      onTouchEnd,
      onTouchStart,
      testID,
    }: {
      data: readonly { id: string }[];
      renderItem: (info: { item: { id: string }; index: number }) => ReactNode;
      onMomentumScrollBegin?: (event: object) => void;
      onMomentumScrollEnd?: (event: object) => void;
      onScrollBeginDrag?: (event: object) => void;
      onScrollEndDrag?: (event: object) => void;
      onTouchCancel?: (event: object) => void;
      onTouchEnd?: (event: object) => void;
      onTouchStart?: (event: object) => void;
      testID?: string;
    }) =>
      React.createElement(
        RNView,
        {
          onMomentumScrollBegin,
          onMomentumScrollEnd,
          onScrollBeginDrag,
          onScrollEndDrag,
          onTouchCancel,
          onTouchEnd,
          onTouchStart,
          testID,
        },
        data.map((item, index) =>
          React.createElement(React.Fragment, { key: item.id }, renderItem({ item, index })),
        ),
      ),
  };
});

function longPressEvent(absoluteX = 120, absoluteY = 260): LongPressGestureEvent {
  return {
    absoluteX,
    absoluteY,
    duration: 625,
    handlerTag: 1,
    numberOfPointers: 1,
    pointerType: 0,
    x: 12,
    y: 24,
  };
}

describe('FileCollection.MenuHost on Android', () => {
  let renderer: ReactTestRenderer | undefined;
  const originalOS = Platform.OS;
  const viewPrototype = (View as unknown as { prototype: Record<string, unknown> }).prototype;
  const originalMeasureInWindow = viewPrototype.measureInWindow;
  const mockMeasureInWindow = jest.fn((cb: (x: number, y: number, w: number, h: number) => void) =>
    cb(300, 400, 32, 32),
  );

  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    viewPrototype.measureInWindow = mockMeasureInWindow;
    mockContextMenu.mockClear();
    mockActionMenu.mockClear();
    mockMenuContent.mockClear();
    mockFocusMenuTarget.mockClear();
    mockFailGesture.mockClear();
    mockMeasureInWindow.mockClear();
    mockGetLongPressMaxDistance.mockClear();
    mockGetLongPressMinDuration.mockClear();
    mockLongPressGestures = [];
    mockNativeMenuMountCount = 0;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    viewPrototype.measureInWindow = originalMeasureInWindow;
  });

  function findMenuContent() {
    return renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'hosted-menu-content',
    );
  }

  function findRowGesture(index: number) {
    const start = mockLongPressGestures.length - 2;
    return mockLongPressGestures[start + index];
  }

  it('mounts one native probe, forwards afterClose callbacks, resolves live items, and preserves TalkBack actions', () => {
    const onRenameA = jest.fn();
    const onDeleteB = jest.fn();
    const a11yActions = [{ label: 'Rename', name: 'rename' }];

    let itemsByKey: Record<string, MenuItem[]> = {
      'file:a': [{ disabled: true, id: 'rename', label: 'Rename', onPress: onRenameA }],
      'file:b': [{ id: 'delete', label: 'Delete', onPress: onDeleteB }],
    };
    const resolveItems = jest.fn((targetKey: string) => itemsByKey[targetKey] ?? []);
    const rows = [
      { id: 'a', name: 'Alpha.pdf' },
      { id: 'b', name: 'Beta.pdf' },
    ];

    const renderTree = (
      dismissKey: string,
      resolver: typeof resolveItems = resolveItems,
      hasMenu = true,
    ) => (
      <FileCollection.MenuHost dismissKey={dismissKey} resolveItems={resolver}>
        <FileCollection.List
          bottomInset={0}
          data={rows}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <FileCollection.Entry
              hasMenu={hasMenu}
              manageLabel={`Manage ${item.name}`}
              manageTestID={`manage-${item.id}`}
              menuAccessibilityActions={a11yActions}
              menuTargetKey={`file:${item.id}`}
              name={item.name}
              preview={<Text>icon</Text>}
              testID={`row-${item.id}`}
            />
          )}
          testID="collection-list"
        />
      </FileCollection.MenuHost>
    );

    act(() => {
      renderer = create(renderTree('scope-1'));
    });

    // Single hidden native probe supplies Android ViewConfiguration to all rows without ContextMenu/ActionMenu wrappers.
    expect(mockContextMenu).not.toHaveBeenCalled();
    expect(mockActionMenu).not.toHaveBeenCalled();
    expect(mockNativeMenuMountCount).toBe(1);
    expect(resolveItems).not.toHaveBeenCalled();
    expect(findRowGesture(0).config.minDuration).toBe(625);
    expect(findRowGesture(0).config.maxDistance).toBe(16);
    expect(findRowGesture(0).config.enabled).toBe(true);

    // Long press opens row A using live resolver.
    act(() => {
      findRowGesture(0).config.onActivate?.(longPressEvent(120, 260));
    });
    expect(findMenuContent().props.isOpen).toBe(true);
    expect(findMenuContent().props.anchor).toEqual({ height: 0, pageX: 120, pageY: 260, width: 0 });
    expect(findMenuContent().props.items[0].disabled).toBe(true);

    // Live state change (e.g. deletion finishes) updates open menu items without reopening.
    itemsByKey = {
      'file:a': [{ disabled: false, id: 'rename', label: 'Rename', onPress: onRenameA }],
      'file:b': [{ id: 'delete', label: 'Delete', onPress: onDeleteB }],
    };
    const nextResolveItems = jest.fn((targetKey: string) => itemsByKey[targetKey] ?? []);
    act(() => {
      renderer!.update(renderTree('scope-1', nextResolveItems));
    });
    expect(findMenuContent().props.items[0].disabled).toBe(false);

    // Blocker #1: selecting a menu item passes afterClose callback through to useMenuState and executes after onClosed.
    const menu = findMenuContent();
    act(() => {
      menu.props.onClose(menu.props.items[0].onPress);
    });
    expect(onRenameA).not.toHaveBeenCalled();
    act(() => {
      menu.props.onClosed();
    });
    expect(onRenameA).toHaveBeenCalledTimes(1);

    // Blocker #4: TalkBack custom accessibility action dispatches the latest enabled menu action.
    const rowA = renderer!.root.find(
      (node) => node.props.testID === 'row-a' && Array.isArray(node.props.accessibilityActions),
    );
    expect(rowA.props.accessibilityActions).toEqual(a11yActions);
    act(() => {
      rowA.props.onAccessibilityAction({
        nativeEvent: { actionName: 'rename' },
      } as AccessibilityActionEvent);
    });
    expect(onRenameA).toHaveBeenCalledTimes(2);

    // Reopen row A, capture stale onClosed, scroll to close, reopen row B via manage button,
    // fire stale onClosed from row A, and verify row B stays open.
    act(() => {
      findRowGesture(0).config.onActivate?.(longPressEvent(100, 200));
    });
    const staleOnClosed = findMenuContent().props.onClosed as () => void;
    act(() => {
      const list = renderer!.root.find(
        (node) => node.type === View && node.props.testID === 'collection-list',
      );
      list.props.onScrollBeginDrag({});
      list.props.onScrollEndDrag({});
    });
    expect(findMenuContent().props.isOpen).toBe(false);

    const manageB = renderer!.root.find(
      (node) => node.props.testID === 'manage-b' && typeof node.props.onPress === 'function',
    );
    act(() => {
      manageB.props.onPress();
    });
    act(() => {
      staleOnClosed();
    });
    expect(mockMeasureInWindow).toHaveBeenCalledTimes(1);
    expect(findMenuContent().props.isOpen).toBe(true);
    expect(findMenuContent().props.anchor).toEqual({
      height: 32,
      pageX: 300,
      pageY: 400,
      width: 32,
    });

    // Deleting the open target closes and unmounts the menu cleanly.
    itemsByKey = {};
    act(() => {
      renderer!.update(
        renderTree(
          'scope-1',
          jest.fn((key: string) => itemsByKey[key] ?? []),
        ),
      );
    });
    expect(renderer!.root.findAllByProps({ testID: 'hosted-menu-content' })).toHaveLength(0);

    // CollectionList owns ScrollInteractionBoundary: momentum scroll fails pending long press
    // and blocks activation until momentum ends and a fresh touch starts.
    const listView = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'collection-list',
    );
    const gestureA = findRowGesture(0);
    const touchEvent = {
      allTouches: [],
      changedTouches: [],
      eventType: 1,
      handlerTag: gestureA.handlerTag,
      numberOfTouches: 1,
      pointerType: 0,
      state: 2,
    } as unknown as GestureTouchEvent;
    mockFailGesture.mockClear();
    act(() => {
      listView.props.onMomentumScrollBegin({});
      gestureA.config.onTouchesDown?.(touchEvent);
      listView.props.onTouchStart({});
      listView.props.onMomentumScrollEnd({});
      gestureA.config.onActivate?.(longPressEvent(120, 260));
    });
    expect(mockFailGesture).toHaveBeenCalledTimes(1);
    expect(mockFailGesture).toHaveBeenCalledWith(gestureA.handlerTag);
    expect(renderer!.root.findAllByProps({ testID: 'hosted-menu-content' })).toHaveLength(0);

    // Fresh touch after momentum ends rearms long press cleanly.
    itemsByKey = {
      'file:a': [{ disabled: false, id: 'rename', label: 'Rename', onPress: onRenameA }],
    };
    act(() => {
      renderer!.update(
        renderTree(
          'scope-1',
          jest.fn((key: string) => itemsByKey[key] ?? []),
        ),
      );
    });
    act(() => {
      listView.props.onTouchStart({});
      findRowGesture(0).config.onActivate?.(longPressEvent(120, 260));
    });
    expect(findMenuContent().props.isOpen).toBe(true);

    // Entering multi-select (hasMenu: false) passes explicit [] to clear native Android TalkBack actions.
    act(() => {
      renderer!.update(
        renderTree(
          'scope-2',
          jest.fn((key: string) => itemsByKey[key] ?? []),
          false,
        ),
      );
    });
    const rowAEditing = renderer!.root.find(
      (node) => node.props.testID === 'row-a' && Array.isArray(node.props.accessibilityActions),
    );
    expect(rowAEditing.props.accessibilityActions).toEqual([]);
  });
});
