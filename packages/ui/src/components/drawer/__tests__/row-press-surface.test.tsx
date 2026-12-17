import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DrawerNavigation } from '../navigation';
import { DrawerRow } from '../row';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  useAnimatedStyle: (style: () => object) => style(),
}));
jest.mock('react-native-gesture-handler', () => {
  const React = jest.requireActual('react');
  return {
    Pressable: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('GesturePressable', { ...props, renderChildren: children }),
  };
});
jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({}),
}));

function StubIcon() {
  return null;
}

describe('Drawer list press surface geometry', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('applies continuous rounded-xl corners on DrawerRow', () => {
    act(() => {
      renderer = create(
        <DrawerRow pressed>
          <Text>Chat</Text>
        </DrawerRow>,
      );
    });

    const row = renderer!.root.findByType(View);
    const classes = String(row.props.className).split(/\s+/);
    expect(classes).toContain('rounded-xl');
    expect(classes).toContain('border-continuous');
    expect(classes).toContain('bg-sidebar-accent');
  });

  it('applies list inset and continuous rounded-xl press highlights on DrawerNavigation', () => {
    act(() => {
      renderer = create(
        <DrawerNavigation
          icon={StubIcon}
          isSelected
          label="Scheduled"
          onPress={jest.fn()}
          progress={{ get: () => 0 } as never}
          testID="drawer-nav"
        />,
      );
    });

    const pressable = renderer!.root.find(
      (node) =>
        node.props?.testID === 'drawer-nav' && typeof node.props?.renderChildren === 'function',
    );
    const wrapper = pressable.props.renderChildren({ pressed: true });
    expect(wrapper.props.className).toContain('px-2 py-0.5');

    const highlight = wrapper.props.children;
    const classes = String(highlight.props.className).split(/\s+/);
    expect(classes).toContain('rounded-xl');
    expect(classes).toContain('border-continuous');
    expect(classes).toContain('bg-sidebar-accent');
  });
});
