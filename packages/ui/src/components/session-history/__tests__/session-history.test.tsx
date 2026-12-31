import { Typography } from '@ui/components/typography';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SessionHistory } from '..';

jest.mock('@cherrystudio/app-icons/icons/clock', () => () => null);
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));
jest.mock('@ui/components/disclosure', () => ({
  DisclosureChevron: () => null,
  DisclosureContent: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('@ui/components/scroll-interaction', () => ({
  ScrollInteractionBoundary: ({ children }: { children: (handlers: object) => React.ReactNode }) =>
    children({}),
}));
jest.mock('@ui/components/tactile-pressable', () => {
  const React = jest.requireActual('react');
  return {
    TactilePressable: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('TactilePressable', { ...props, renderChildren: children }),
  };
});

describe('SessionHistory', () => {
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

    for (const testID of ['history-group', 'history-item']) {
      const pressable = renderer!.root.find(
        (node) => node.props.testID === testID && typeof node.props.renderChildren === 'function',
      );
      expect(pressable.props.className).toContain('py-0.5');
      const surface = pressable.props.renderChildren({ pressed: true });
      expect(surface.props.collapsable).toBe(false);
      expect(surface.props.className.split(/\s+/)).toEqual(
        expect.arrayContaining(['rounded-xl', 'border-continuous', 'bg-secondary']),
      );
    }
  });

  it('keeps the timestamp beside a plain title and below a title with details', () => {
    const item = { interactive: false, selected: false, title: 'Daily digest', timestamp: '09:00' };
    act(() => {
      renderer = create(<SessionHistory.Item {...item} />);
    });
    const title = renderer!.root.findByType(Typography.Body);
    expect(title.props.numberOfLines).toBe(1);
    expect(title.parent).toBe(renderer!.root.findByType(Typography.Caption).parent);

    act(() => {
      renderer!.update(<SessionHistory.Item {...item} badge="Completed" />);
    });
    const summary = renderer!.root.findByType(Typography.Body);
    const timestamp = renderer!.root.findByType(Typography.Caption);
    expect(summary.props.numberOfLines).toBe(2);
    expect(summary.parent).not.toBe(timestamp.parent);
    expect(timestamp.parent!.children).toContain('Completed');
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
