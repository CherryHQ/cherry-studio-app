import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { HeaderActionGroup } from '../HeaderActionGroup.android';

jest.mock('@cherrystudio/ui/components', () => ({
  TactilePressable: jest.requireActual('react-native').Pressable,
  Menu: ({ children }: { children: ReactElement }) => children,
}));

jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: (false | null | string | undefined)[]) => values.filter(Boolean).join(' '),
}));

describe('HeaderActionGroup.android', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps adjacent actions in separate 48dp targets around the 36dp inset surface', () => {
    const Icon = () => null;

    act(() => {
      renderer = create(
        <HeaderActionGroup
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
          placement="right"
        />,
      );
    });

    const group = renderer!.root.findByProps({ className: 'relative flex-row items-center' });
    const surface = group.findByProps({ pointerEvents: 'none' });
    const actions = renderer!.root.findAll(
      (node) => typeof node.type === 'string' && node.props.accessibilityRole === 'button',
    );

    expect(surface.props.className).toContain('absolute inset-1.5');
    expect(surface.props.className).toContain('bg-card shadow-xs');
    expect(actions).toHaveLength(2);
    actions.forEach((action) => {
      expect(action.props.className.split(' ')).toContain('size-12');
      expect(action.props.hitSlop).toBeUndefined();
    });
  });

  it('keeps a short label action wider than the circular icon target', () => {
    act(() => {
      renderer = create(
        <HeaderActionGroup
          actions={[{ key: 'save', label: 'Save', onPress: jest.fn(), type: 'label' }]}
          placement="right"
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
