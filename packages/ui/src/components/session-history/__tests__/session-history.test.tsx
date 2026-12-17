import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SessionHistory } from '../session-history';

jest.mock('@cherrystudio/app-icons/icons/clock', () => () => null);
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
jest.mock('../../disclosure', () => ({
  DisclosureChevron: () => null,
  DisclosureContent: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../../scroll-interaction', () => ({
  ScrollInteractionBoundary: ({ children }: { children: (handlers: object) => React.ReactNode }) =>
    children({}),
}));
jest.mock('../../tactile-pressable', () => {
  const React = jest.requireActual('react');
  return {
    TactilePressable: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('TactilePressable', { ...props, renderChildren: children }),
  };
});

describe('SessionHistory press surface geometry', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('applies vertical highlight inset and continuous rounded-xl corners to Group and Item', () => {
    act(() => {
      renderer = create(
        <SessionHistory>
          <SessionHistory.Group
            expanded
            onToggle={jest.fn()}
            subtitle="Daily"
            title="Morning Brief"
            toggleTestID="history-group"
          >
            <SessionHistory.Item
              onPress={jest.fn()}
              selected={false}
              testID="history-item"
              title="Run 1"
            />
          </SessionHistory.Group>
        </SessionHistory>,
      );
    });

    const groupPressable = renderer!.root.find(
      (node) =>
        node.props?.testID === 'history-group' && typeof node.props?.renderChildren === 'function',
    );
    expect(groupPressable.props.className).toContain('py-0.5');
    const groupClasses = String(
      groupPressable.props.renderChildren({ pressed: true }).props.className,
    ).split(/\s+/);
    expect(groupClasses).toContain('rounded-xl');
    expect(groupClasses).toContain('border-continuous');
    expect(groupClasses).toContain('bg-secondary');

    const itemPressable = renderer!.root.find(
      (node) =>
        node.props?.testID === 'history-item' && typeof node.props?.renderChildren === 'function',
    );
    expect(itemPressable.props.className).toContain('py-0.5');
    const itemClasses = String(
      itemPressable.props.renderChildren({ pressed: true }).props.className,
    ).split(/\s+/);
    expect(itemClasses).toContain('rounded-xl');
    expect(itemClasses).toContain('border-continuous');
    expect(itemClasses).toContain('bg-secondary');
  });

  it('renders passive non-interactive rows without TactilePressable and displays section labels and badges', () => {
    act(() => {
      renderer = create(
        <SessionHistory>
          <SessionHistory.Group
            badge="Paused"
            expanded
            onToggle={jest.fn()}
            subtitle="Daily"
            title="Morning Brief"
            toggleTestID="history-group"
          >
            <SessionHistory.SectionLabel>Recent runs</SessionHistory.SectionLabel>
            <SessionHistory.Item
              badge="Skipped"
              description="No report was delivered"
              interactive={false}
              selected={false}
              testID="passive-run-item"
              timestamp="09:00"
              title="Run 2"
            />
          </SessionHistory.Group>
        </SessionHistory>,
      );
    });

    const pressables = renderer!.root.findAllByType('TactilePressable' as never);
    expect(pressables.map((node) => node.props.testID)).toEqual(['history-group']);
    expect(renderer!.root.findByProps({ testID: 'passive-run-item' })).toBeTruthy();
    const json = JSON.stringify(renderer!.toJSON());
    expect(json).toContain('Recent runs');
    expect(json).toContain('No report was delivered');
    expect(json).toContain('Skipped');
  });
});
