import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DrawerBranchFrame } from '../branch';
import { DrawerNavigation } from '../navigation';
import { DrawerPressable } from '../pressable';
import { DrawerRow } from '../row';

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  return {
    __esModule: true,
    default: {
      View: ({ children, ...props }: { children?: React.ReactNode }) =>
        React.createElement('AnimatedView', props, children),
    },
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (initial: number) => ({ get: () => initial, set: jest.fn() }),
  };
});
jest.mock('react-native-gesture-handler', () => {
  const React = jest.requireActual('react');
  return {
    Pressable: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('GesturePressable', { ...props, renderChildren: children }),
  };
});
jest.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => ({ resolvedClassName: className }),
  useUniwind: () => ({ theme: 'light' }),
}));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: () => ['#000', '#666', '#fff'],
}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Line: 'Line',
  Path: 'Path',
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

  it('renders an inset continuous rounded-xl press backdrop on DrawerRow without altering padding', () => {
    act(() => {
      renderer = create(
        <DrawerRow pressed>
          <Text>Chat</Text>
        </DrawerRow>,
      );
    });

    const backdrop = renderer!.root.find(
      (node) =>
        node.type === View &&
        typeof node.props?.className === 'string' &&
        node.props.className.includes('bg-sidebar-accent'),
    );
    const classes = String(backdrop.props.className).split(/\s+/);
    expect(classes).toContain('inset-y-0.5');
    expect(classes).toContain('rounded-xl');
    expect(classes).toContain('border-continuous');
  });

  it('paints pressed branch highlights on the stationary frame outside the translated canvas', () => {
    act(() => {
      renderer = create(
        <DrawerBranchFrame
          position={{
            ancestorContinuations: [],
            depth: 1,
            expanded: false,
            hasFollowingSibling: false,
            kind: 'item',
            onSelectedPath: false,
          }}
        >
          {(renderCanvas) =>
            renderCanvas(
              <DrawerRow pressed={false}>
                <Text>Branch child</Text>
              </DrawerRow>,
              { pressed: true },
            )
          }
        </DrawerBranchFrame>,
      );
    });

    const backdrop = renderer!.root.find(
      (node) =>
        node.type === View &&
        typeof node.props?.className === 'string' &&
        node.props.className.includes('bg-sidebar-accent'),
    );
    const classes = String(backdrop.props.className).split(/\s+/);
    expect(classes).toContain('inset-y-0.5');
    expect(classes).toContain('rounded-xl');
    expect(classes).toContain('border-continuous');

    // The translated AnimatedView canvas sits as a sibling of the stationary backdrop, not its ancestor.
    const canvas = renderer!.root.findAllByType('AnimatedView')[1]!;
    expect(
      canvas.findAll(
        (node) =>
          typeof node.props?.className === 'string' &&
          node.props.className.includes('bg-sidebar-accent'),
      ),
    ).toHaveLength(0);
  });

  it('lets flat rows without a branch position paint their own inset highlight inside DrawerRow', () => {
    act(() => {
      renderer = create(
        <DrawerBranchFrame>
          {(renderCanvas) =>
            renderCanvas(
              <DrawerRow pressed>
                <Text>Flat row</Text>
              </DrawerRow>,
            )
          }
        </DrawerBranchFrame>,
      );
    });

    const backdrop = renderer!.root.find(
      (node) =>
        node.type === View &&
        typeof node.props?.className === 'string' &&
        node.props.className.includes('bg-sidebar-accent'),
    );
    const classes = String(backdrop.props.className).split(/\s+/);
    expect(classes).toContain('inset-y-0.5');
    expect(classes).toContain('rounded-xl');
    expect(classes).toContain('border-continuous');
  });

  it('applies 2px vertical inset and continuous rounded-xl press highlights on group DrawerPressable', () => {
    act(() => {
      renderer = create(
        <DrawerPressable onPress={jest.fn()} testID="drawer-group" variant="group">
          <Text>Chevron</Text>
        </DrawerPressable>,
      );
    });

    const pressable = renderer!.root.find(
      (node) =>
        node.props?.testID === 'drawer-group' && typeof node.props?.renderChildren === 'function',
    );
    expect(pressable.props.style({ pressed: true })[0]).toEqual({
      resolvedClassName: 'min-h-12 w-11 items-center justify-center py-0.5',
    });

    expect(pressable.props.renderChildren({ pressed: false }).props.collapsable).toBe(false);
    const highlight = pressable.props.renderChildren({ pressed: true });
    expect(highlight.props.collapsable).toBe(false);
    const classes = String(highlight.props.className).split(/\s+/);
    expect(classes).toContain('min-h-11');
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

    expect(
      pressable.props.renderChildren({ pressed: false }).props.children.props.collapsable,
    ).toBe(false);
    const highlight = wrapper.props.children;
    expect(highlight.props.collapsable).toBe(false);
    const classes = String(highlight.props.className).split(/\s+/);
    expect(classes).toContain('rounded-xl');
    expect(classes).toContain('border-continuous');
    expect(classes).toContain('bg-sidebar-accent');
  });
});
