import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EditedHistoryDisclosure } from '../edited-history-disclosure';

const mockSelectionHaptic = jest.fn();

jest.mock('../../../haptics', () => ({
  haptics: {
    selection: () => mockSelectionHaptic(),
  },
}));

jest.mock('../../background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children?: ReactNode }) => children,
}));

jest.mock('../../disclosure', () => {
  const { createElement } = jest.requireActual('react');
  return {
    DisclosureChevron: (props: object) => createElement('DisclosureChevron', props),
    DisclosureContent: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
      createElement('DisclosureContent', { testID }, children),
  };
});

jest.mock('../../tactile-pressable', () => {
  const { createElement } = jest.requireActual('react');
  return {
    TactilePressable: ({
      children,
      ...props
    }: {
      children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    }) =>
      createElement(
        'TactilePressable',
        props,
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

describe('EditedHistoryDisclosure', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders nothing when there are no prior revisions (Rest = Silent)', () => {
    act(() => {
      renderer = create(
        <EditedHistoryDisclosure
          label="Edited"
          revisions={[]}
          testID="edit-history"
          title="Previous edits"
        />,
      );
    });

    expect(renderer!.toJSON()).toBeNull();
  });

  test('starts collapsed with a quiet muted Edited cue and expands to reveal revisions on tap', () => {
    const onExpandedChange = jest.fn();
    const revisions = [
      { id: 'rev-2', label: 'Edit 1', text: 'Second draft', timestampLabel: '04/12 10:15' },
      { id: 'rev-1', label: 'Original', text: 'First draft', timestampLabel: '04/12 10:00' },
    ];
    act(() => {
      renderer = create(
        <EditedHistoryDisclosure
          accessibilityHint="Inspect previous edits"
          label="Edited"
          onExpandedChange={onExpandedChange}
          revisions={revisions}
          testID="edit-history"
          title="Previous edits"
        />,
      );
    });

    const trigger = renderer!.root.findByProps({ testID: 'edit-history-trigger' });
    expect(trigger.props.accessibilityState).toEqual({ expanded: false });
    expect(trigger.props.accessibilityLabel).toBe('Edited');

    const labelText = trigger.findByType(Text);
    expect(labelText.props.children).toBe('Edited');
    expect(labelText.props.className).toContain('text-xs');
    expect(labelText.props.className).toContain('text-muted-foreground');

    const content = renderer!.root.findByProps({ testID: 'edit-history-content' });
    expect(content.props.children).toBeNull();

    act(() => trigger.props.onPress());
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(1);
    expect(onExpandedChange).toHaveBeenCalledWith(true);

    const expandedTexts = renderer!.root
      .findByProps({ testID: 'edit-history-content' })
      .findAllByType(Text)
      .map((node) => node.props.children);
    expect(expandedTexts).toEqual([
      'Previous edits',
      'Edit 1',
      '04/12 10:15',
      'Second draft',
      'Original',
      '04/12 10:00',
      'First draft',
    ]);

    act(() => renderer!.root.findByProps({ testID: 'edit-history-trigger' }).props.onPress());
    expect(mockSelectionHaptic).toHaveBeenCalledTimes(2);
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    expect(
      renderer!.root.findByProps({ testID: 'edit-history-content' }).props.children,
    ).toBeNull();
  });

  test('honors controlled expanded state', () => {
    const onExpandedChange = jest.fn();
    act(() => {
      renderer = create(
        <EditedHistoryDisclosure
          expanded
          label="Edited"
          onExpandedChange={onExpandedChange}
          revisions={[{ id: 'rev-1', label: 'Original', text: 'Original prompt' }]}
          testID="edit-history"
          title="Previous edits"
        />,
      );
    });

    expect(
      renderer!.root.findByProps({ testID: 'edit-history-trigger' }).props.accessibilityState,
    ).toEqual({ expanded: true });
    expect(
      renderer!.root
        .findByProps({ testID: 'edit-history-content' })
        .findAllByType(Text)
        .map((node) => node.props.children),
    ).toContain('Original prompt');

    act(() => renderer!.root.findByProps({ testID: 'edit-history-trigger' }).props.onPress());
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    // Still controlled as true until parent updates the prop.
    expect(
      renderer!.root.findByProps({ testID: 'edit-history-content' }).props.children,
    ).not.toBeNull();
  });
});
