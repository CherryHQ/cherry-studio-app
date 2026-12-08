import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ActionMenu } from '../action-menu.ios';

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

describe('ActionMenu', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('projects flat actions with a tap trigger and dispatches the selected action', () => {
    const onEdit = jest.fn();
    const onDelete = jest.fn();

    act(() => {
      renderer = create(
        <ActionMenu
          items={[
            { checked: false, id: 'edit', label: 'Edit', onPress: onEdit },
            {
              checked: true,
              destructive: true,
              disabled: true,
              id: 'delete',
              label: 'Delete',
              onPress: onDelete,
            },
          ]}
        >
          <Text>Open</Text>
        </ActionMenu>,
      );
    });

    const menu = renderer!.root.findByProps({ mockComponent: 'native-menu' });

    expect(menu.props.trigger).toBe('tap');
    expect(menu.props.items).toEqual([
      {
        checked: 'off',
        destructive: false,
        disabled: false,
        group: '',
        icon: 'none',
        id: 'edit',
        label: 'Edit',
      },
      {
        checked: 'on',
        destructive: true,
        disabled: true,
        group: '',
        icon: 'none',
        id: 'delete',
        label: 'Delete',
      },
    ]);

    act(() => menu.props.onAction.f('delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('keeps the native action callback stable while dispatching the latest item handler', () => {
    const initialPress = jest.fn();
    const latestPress = jest.fn();
    const renderMenu = (onPress: () => void) => (
      <ActionMenu items={[{ id: 'edit', label: 'Edit', onPress }]}>
        <Text>Open</Text>
      </ActionMenu>
    );

    act(() => {
      renderer = create(renderMenu(initialPress));
    });
    const menu = renderer!.root.findByProps({ mockComponent: 'native-menu' });
    const onAction = menu.props.onAction;

    act(() => renderer!.update(renderMenu(latestPress)));
    expect(menu.props.onAction).toBe(onAction);

    act(() => onAction.f('edit'));
    expect(latestPress).toHaveBeenCalledTimes(1);
    expect(initialPress).not.toHaveBeenCalled();
  });

  it('preserves section groups and dispatches actions by id rather than group', () => {
    const onCopy = jest.fn();
    const onShare = jest.fn();
    const onDelete = jest.fn();

    act(() => {
      renderer = create(
        <ActionMenu
          items={[
            { group: 'content', id: 'copy', label: 'Copy', onPress: onCopy },
            { group: 'content', id: 'share', label: 'Share', onPress: onShare },
            { group: 'manage', id: 'delete', label: 'Delete', onPress: onDelete },
          ]}
        >
          <Text>Open</Text>
        </ActionMenu>,
      );
    });

    const menu = renderer!.root.findByProps({ mockComponent: 'native-menu' });
    expect(
      menu.props.items.map(({ group, id }: { group: string; id: string }) => ({ group, id })),
    ).toEqual([
      { group: 'content', id: 'copy' },
      { group: 'content', id: 'share' },
      { group: 'manage', id: 'delete' },
    ]);

    act(() => menu.props.onAction.f('share'));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onCopy).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('uses none for regular actions and ignores unknown native ids', () => {
    const onPress = jest.fn();

    act(() => {
      renderer = create(
        <ActionMenu items={[{ id: 'known', label: 'Known', onPress }]}>
          <Text>Open</Text>
        </ActionMenu>,
      );
    });

    const menu = renderer!.root.findByProps({ mockComponent: 'native-menu' });
    expect(menu.props.items[0].checked).toBe('none');
    expect(menu.props.items[0].icon).toBe('none');

    act(() => menu.props.onAction.f('missing'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('forwards a semantic icon token so the native view can resolve its artwork', () => {
    act(() => {
      renderer = create(
        <ActionMenu items={[{ icon: 'branch', id: 'fork', label: 'Branch', onPress: jest.fn() }]}>
          <Text>Open</Text>
        </ActionMenu>,
      );
    });

    const menu = renderer!.root.findByProps({ mockComponent: 'native-menu' });
    expect(menu.props.items[0].icon).toBe('branch');
  });

  it('renders its child directly when no items are available', () => {
    act(() => {
      renderer = create(
        <ActionMenu items={[]}>
          <View testID="trigger" />
        </ActionMenu>,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'trigger' })).toBeDefined();
    expect(renderer!.root.findAllByProps({ mockComponent: 'native-menu' })).toHaveLength(0);
  });

  it.each([
    { name: 'disabled prop', props: { disabled: true } },
    { name: 'accessibility state', props: { accessibilityState: { disabled: true } } },
    { name: 'pointer events', props: { pointerEvents: 'none' as const } },
  ])('removes the native menu while the trigger is disabled via $name', ({ props }) => {
    const onPress = jest.fn();
    const items = [{ id: 'translate', label: 'Translate', onPress }];
    const renderMenu = (isDisabled: boolean) => (
      <ActionMenu items={items}>
        <Pressable {...(isDisabled ? props : {})} testID="trigger" />
      </ActionMenu>
    );

    act(() => {
      renderer = create(renderMenu(false));
    });
    act(() =>
      renderer!.root.findByProps({ mockComponent: 'native-menu' }).props.onAction.f('translate'),
    );
    expect(onPress).toHaveBeenCalledTimes(1);

    act(() => renderer!.update(renderMenu(true)));
    expect(renderer!.root.findByProps({ testID: 'trigger' })).toBeDefined();
    expect(renderer!.root.findAllByProps({ mockComponent: 'native-menu' })).toHaveLength(0);
    expect(onPress).toHaveBeenCalledTimes(1);

    act(() => renderer!.update(renderMenu(false)));
    act(() =>
      renderer!.root.findByProps({ mockComponent: 'native-menu' }).props.onAction.f('translate'),
    );
    expect(onPress).toHaveBeenCalledTimes(2);
  });
});
