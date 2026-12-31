import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { InlineHeaderActionGroup } from '../action';

jest.mock('@ui/components/tactile-pressable', () => ({
  TactilePressable: jest.requireActual('react-native').Pressable,
}));
jest.mock('@ui/components/menu', () => ({ ActionMenu: () => null }));
jest.mock('@ui/components/surface', () => ({ Surface: 'Surface' }));

describe('InlineHeaderActionGroup', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps adjacent actions in separate 48dp targets around the 36dp inset surface', () => {
    const Icon = () => null;

    act(() => {
      renderer = create(
        <InlineHeaderActionGroup
          actions={[
            {
              accessibilityLabel: 'First',
              icon: Icon,
              key: 'first',
              onPress: jest.fn(),
              type: 'icon',
            },
            {
              accessibilityLabel: 'Second',
              icon: Icon,
              key: 'second',
              onPress: jest.fn(),
              type: 'icon',
            },
          ]}
        />,
      );
    });

    const group = renderer!.root.findByProps({ className: 'relative flex-row items-center' });
    const surfaceContainer = group.findByProps({ pointerEvents: 'none' });
    const surface = surfaceContainer.findByType('Surface' as never);
    const actions = renderer!.root.findAll(
      (node) => typeof node.type === 'string' && node.props.accessibilityRole === 'button',
    );

    expect(surfaceContainer.props.className).toContain('absolute inset-1.5');
    expect(surface.props).toMatchObject({
      className: 'shadow-xs',
      shape: 'pill',
    });
    expect(actions).toHaveLength(2);
    actions.forEach((action) => {
      expect(action.props.className.split(' ')).toContain('size-12');
      expect(action.props.hitSlop).toBeUndefined();
    });
  });

  it('keeps a short label action wider than the circular icon target', () => {
    act(() => {
      renderer = create(
        <InlineHeaderActionGroup
          actions={[{ key: 'save', label: 'Save', onPress: jest.fn(), type: 'label' }]}
        />,
      );
    });

    const action = renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.accessibilityRole === 'button',
    );
    const classNames = action.props.className.split(' ');

    expect(classNames).toContain('min-h-12');
    expect(classNames).toContain('min-w-16');
    expect(classNames).not.toContain('min-w-12');
  });
});
