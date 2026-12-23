import type { ReactNode } from 'react';
import { Platform, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FileCollection } from '../file-collection';

const mockContextMenu = jest.fn(({ children }: { children?: ReactNode }) => children);
const mockActionMenu = jest.fn(({ children }: { children?: ReactNode }) => children);
const mockMenuContent = jest.fn((props: Record<string, unknown>) => (
  <View {...props} testID="hosted-menu-content" />
));

jest.mock('../../menu', () => ({
  ActionMenu: (props: { children?: ReactNode }) => mockActionMenu(props),
  ContextMenu: (props: { children?: ReactNode }) => mockContextMenu(props),
}));

jest.mock('../../menu/menu-content', () => ({
  MenuContent: (props: Record<string, unknown>) => mockMenuContent(props),
}));

jest.mock('@legendapp/list/react-native', () => {
  const React = jest.requireActual('react');
  const { View: RNView } = jest.requireActual('react-native');
  return {
    LegendList: ({
      data,
      renderItem,
      onScrollBeginDrag,
      testID,
    }: {
      data: readonly { id: string }[];
      renderItem: (info: { item: { id: string }; index: number }) => ReactNode;
      onScrollBeginDrag?: (event: object) => void;
      testID?: string;
    }) =>
      React.createElement(
        RNView,
        { onScrollBeginDrag, testID },
        data.map((item, index) =>
          React.createElement(React.Fragment, { key: item.id }, renderItem({ item, index })),
        ),
      ),
  };
});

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
    mockMeasureInWindow.mockClear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    viewPrototype.measureInWindow = originalMeasureInWindow;
  });

  it('skips per-row menu wrappers, resolves items lazily, and closes on scroll or dismissKey change', () => {
    const getItemsA = jest.fn(() => [{ id: 'rename', label: 'Rename', onPress: jest.fn() }]);
    const getItemsB = jest.fn(() => [{ id: 'delete', label: 'Delete', onPress: jest.fn() }]);
    const rows = [
      { getMenuItems: getItemsA, id: 'a', name: 'Alpha.pdf' },
      { getMenuItems: getItemsB, id: 'b', name: 'Beta.pdf' },
    ];

    const renderTree = (dismissKey: string) => (
      <FileCollection.MenuHost dismissKey={dismissKey}>
        <FileCollection.List
          bottomInset={0}
          data={rows}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <FileCollection.Entry
              getMenuItems={item.getMenuItems}
              hasMenu
              manageLabel={`Manage ${item.name}`}
              manageTestID={`manage-${item.id}`}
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

    expect(mockContextMenu).not.toHaveBeenCalled();
    expect(mockActionMenu).not.toHaveBeenCalled();
    expect(getItemsA).not.toHaveBeenCalled();
    expect(getItemsB).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ testID: 'hosted-menu-content' })).toHaveLength(0);

    // Long press resolves row A's items lazily and opens a single hosted menu.
    const rowA = renderer!.root.find(
      (node) => node.props.testID === 'row-a' && typeof node.props.onLongPress === 'function',
    );
    act(() => {
      rowA.props.onLongPress({ nativeEvent: { pageX: 120, pageY: 260 } });
    });
    expect(getItemsA).toHaveBeenCalled();
    expect(getItemsB).not.toHaveBeenCalled();
    const menus = renderer!.root.findAll(
      (node) => node.type === View && node.props.testID === 'hosted-menu-content',
    );
    expect(menus).toHaveLength(1);
    expect(menus[0].props.isOpen).toBe(true);
    expect(menus[0].props.anchor).toEqual({ height: 0, pageX: 120, pageY: 260, width: 0 });

    // Scrolling closes the hosted menu. Capture its trailing onClosed callback.
    const staleOnClosed = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'hosted-menu-content',
    ).props.onClosed as () => void;
    act(() => {
      renderer!.root
        .find((node) => node.type === View && node.props.testID === 'collection-list')
        .props.onScrollBeginDrag({});
    });
    expect(
      renderer!.root.find(
        (node) => node.type === View && node.props.testID === 'hosted-menu-content',
      ).props.isOpen,
    ).toBe(false);

    // Reopen via manage button (measureInWindow), fire stale onClosed from row A,
    // verify row B stays open, and dismiss via dismissKey change.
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
    expect(getItemsB).toHaveBeenCalled();
    expect(
      renderer!.root.find(
        (node) => node.type === View && node.props.testID === 'hosted-menu-content',
      ).props.anchor,
    ).toEqual({
      height: 32,
      pageX: 300,
      pageY: 400,
      width: 32,
    });
    expect(
      renderer!.root.find(
        (node) => node.type === View && node.props.testID === 'hosted-menu-content',
      ).props.isOpen,
    ).toBe(true);

    act(() => {
      renderer!.update(renderTree('scope-2'));
    });
    expect(
      renderer!.root.find(
        (node) => node.type === View && node.props.testID === 'hosted-menu-content',
      ).props.isOpen,
    ).toBe(false);
  });
});
