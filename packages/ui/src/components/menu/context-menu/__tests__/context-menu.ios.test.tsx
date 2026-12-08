import { type ReactNode, useEffect } from 'react';
import { type GestureResponderEvent, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ContextMenuExclusion } from '../context-menu-exclusion';
import { ContextMenu } from '../context-menu.ios';

type NativeMenuProps = {
  children?: ReactNode;
  items: unknown[];
  onAction: { f: (id: string) => void };
  trigger: string;
};

jest.mock('react-native-nitro-modules', () => {
  const React = jest.requireActual('react');
  const { View: NativeView } = jest.requireActual('react-native');

  return {
    callback: (f: unknown) => ({ f }),
    getHostComponent:
      () =>
      ({ children, ...props }: NativeMenuProps) =>
        React.createElement(NativeView, { ...props, mockComponent: 'native-menu' }, children),
  };
});

describe('ContextMenu.ios', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('presents through the system long-press interaction and dispatches actions', () => {
    const onRename = jest.fn();

    act(() => {
      renderer = create(
        <ContextMenu items={[{ id: 'rename', label: 'Rename', onPress: onRename }]}>
          <ContextMenu.Trigger testID="row">
            <Text>Row</Text>
          </ContextMenu.Trigger>
        </ContextMenu>,
      );
    });

    const menu = renderer!.root.findByProps({ mockComponent: 'native-menu' });
    expect(menu.props.trigger).toBe('longPress');

    // Accessibility for the system interaction is UIKit-owned; the child is not
    // rewritten with custom actions on iOS.
    const row = renderer!.root.find((node) => node.type === View && node.props.testID === 'row');
    expect(row.props.accessibilityActions).toBeUndefined();
    expect(row.props.requireToFail).toBeUndefined();

    act(() => menu.props.onAction.f('rename'));
    expect(onRename).toHaveBeenCalledTimes(1);
  });

  it('keeps the native action callback stable while dispatching the latest item handler', () => {
    const initialPress = jest.fn();
    const latestPress = jest.fn();
    const renderMenu = (onPress: () => void) => (
      <ContextMenu items={[{ id: 'rename', label: 'Rename', onPress }]}>
        <Text>Row</Text>
      </ContextMenu>
    );

    act(() => {
      renderer = create(renderMenu(initialPress));
    });
    const menu = renderer!.root.findByProps({ mockComponent: 'native-menu' });
    const onAction = menu.props.onAction;

    act(() => renderer!.update(renderMenu(latestPress)));
    expect(menu.props.onAction).toBe(onAction);

    act(() => onAction.f('rename'));
    expect(latestPress).toHaveBeenCalledTimes(1);
    expect(initialPress).not.toHaveBeenCalled();
  });

  it('enables the native menu without remounting streamed content', () => {
    const onMount = jest.fn();
    function Content() {
      useEffect(onMount, []);
      return <Text>Answer</Text>;
    }
    const content = <Content />;
    act(() => {
      renderer = create(<ContextMenu items={[]}>{content}</ContextMenu>);
    });

    expect(renderer!.root.findByProps({ mockComponent: 'native-menu' }).props.items).toEqual([]);
    act(() => {
      renderer?.update(
        <ContextMenu items={[{ id: 'copy', label: 'Copy', onPress: jest.fn() }]}>
          {content}
        </ContextMenu>,
      );
    });
    expect(renderer!.root.findByProps({ mockComponent: 'native-menu' }).props.items).toHaveLength(
      1,
    );
    expect(onMount).toHaveBeenCalledTimes(1);
  });

  it('withholds native menu items for an excluded touch until the next ordinary touch', () => {
    const onControlTouch = jest.fn();
    const items = [{ id: 'copy', label: 'Copy', onPress: jest.fn() }];
    const content = (
      <View>
        <ContextMenuExclusion onTouchStart={onControlTouch} testID="control">
          <Text>Open details</Text>
        </ContextMenuExclusion>
      </View>
    );
    act(() => {
      renderer = create(<ContextMenu items={items}>{content}</ContextMenu>);
    });

    const anchor = renderer!.root.find(
      (node) => node.type === View && node.props.collapsable === false,
    );
    const control = renderer!.root.find(
      (node) => node.type === View && node.props.testID === 'control',
    );
    const excludedTouch = { nativeEvent: { touches: [{}] } } as unknown as GestureResponderEvent;
    act(() => {
      control.props.onTouchStart(excludedTouch);
      anchor.props.onTouchStart(excludedTouch);
    });
    expect(onControlTouch).toHaveBeenCalledWith(excludedTouch);
    expect(renderer!.root.findByProps({ mockComponent: 'native-menu' }).props.items).toEqual([]);

    // A content/action update must not restore a menu during the excluded touch.
    act(() => {
      renderer?.update(<ContextMenu items={[...items]}>{content}</ContextMenu>);
    });
    expect(renderer!.root.findByProps({ mockComponent: 'native-menu' }).props.items).toEqual([]);

    act(() => anchor.props.onTouchStart({ nativeEvent: { touches: [{}] } }));
    expect(renderer!.root.findByProps({ mockComponent: 'native-menu' }).props.items).toHaveLength(
      1,
    );
  });

  it.each([
    { name: 'no view props', props: {} },
    { name: 'undefined view props', props: { style: undefined } },
  ])('skips the exclusion view outside a menu with $name', ({ props }) => {
    act(() => {
      renderer = create(
        <ContextMenuExclusion {...props}>
          <Text>Open details</Text>
        </ContextMenuExclusion>,
      );
    });

    expect(renderer!.root.findByType(Text).props.children).toBe('Open details');
    expect(renderer!.root.findAllByType(View)).toHaveLength(0);
  });

  it('preserves view props and the original touch handler outside a menu', () => {
    const onTouchStart = jest.fn();
    const onLayout = jest.fn();
    const style = { padding: 8 };
    act(() => {
      renderer = create(
        <ContextMenuExclusion
          className="flex-1"
          onLayout={onLayout}
          onTouchStart={onTouchStart}
          style={style}
          testID="control"
        >
          <Text>Open details</Text>
        </ContextMenuExclusion>,
      );
    });

    const view = renderer!.root.findByType(View);
    expect(view.props).toMatchObject({ className: 'flex-1', onLayout, style, testID: 'control' });
    expect(view.props.onTouchStart).toBe(onTouchStart);
    expect(view.findByType(Text).props.children).toBe('Open details');
  });
});
