import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { MessageActions } from '../actions';
import { MessageFooter } from '../footer';
import { selectFittingUsageCandidateIndex } from '../usage';

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { Text: RNText, View: RNView } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: {
      Text: (props: object) => React.createElement(RNText, props),
      View: (props: object) => React.createElement(RNView, props),
    },
  };
});

jest.mock('@ui/motion/presets', () => ({
  fadeFastEnter: undefined,
}));

jest.mock('@ui/components/background-press', () => ({
  BackgroundPressExclusion: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('@ui/components/button', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Button: ({ children, icon, ...props }: { children?: ReactNode; icon?: ReactNode }) =>
      createElement('Button', props, icon, children),
  };
});

jest.mock('@cherrystudio/app-icons/icons/info', () => {
  const { createElement } = jest.requireActual('react');
  return function MockInfoIcon(props: object) {
    return createElement('InfoIcon', props);
  };
});

describe('selectFittingUsageCandidateIndex', () => {
  const candidates = ['27.3k · 1分32秒', '27.3k Tokens', '27.3k'] as const;
  const widths = new Map<string, number>([
    ['27.3k · 1分32秒', 102.2],
    ['27.3k Tokens', 84.6],
    ['27.3k', 38.4],
  ]);

  test('picks the richest candidate that fits without subpixel overflow', () => {
    expect(selectFittingUsageCandidateIndex(null, candidates, widths)).toBe(0);
    expect(selectFittingUsageCandidateIndex(0, candidates, widths)).toBeNull();
    expect(selectFittingUsageCandidateIndex(103, candidates, widths)).toBe(0);
    // 102.2 rounds up to 103, so 102.9 floors to 102 and steps down rather than clipping.
    expect(selectFittingUsageCandidateIndex(102.9, candidates, widths)).toBe(1);
    expect(selectFittingUsageCandidateIndex(85, candidates, widths)).toBe(1);
    expect(selectFittingUsageCandidateIndex(84.2, candidates, widths)).toBe(2);
    expect(selectFittingUsageCandidateIndex(39, candidates, widths)).toBe(2);
    expect(selectFittingUsageCandidateIndex(38, candidates, widths)).toBeNull();
  });

  test('stays optimistic while unmeasured and ignores invalid zero widths', () => {
    expect(selectFittingUsageCandidateIndex(50, candidates, new Map())).toBe(0);
    expect(
      selectFittingUsageCandidateIndex(50, candidates, new Map([['27.3k · 1分32秒', 0]])),
    ).toBe(0);
    expect(selectFittingUsageCandidateIndex(160, [], widths)).toBeNull();
  });
});

describe('MessageFooter and MessageFooter.Usage', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('a standalone disclaimer never reserves a second toolbar', () => {
    const note = (phase: 'pending' | 'settled') => (
      <MessageFooter id="answer" phase={phase} disclaimer="Check the answer" />
    );
    act(() => {
      renderer = create(note('pending'));
    });
    expect(renderer!.toJSON()).toBeNull();
    act(() => renderer!.update(note('settled')));
    expect(renderer!.root.findAllByType(View)).toHaveLength(0);
    expect(renderer!.root.findByType(Text).props.children).toBe('Check the answer');
  });

  function usageButton(): ReactTestInstance {
    return renderer!.root.findByType('Button' as never);
  }

  function visibleText(): string | undefined {
    const texts = usageButton().findAllByType(Text);
    return texts[0]?.props.children as string | undefined;
  }

  function layoutSlot(width: number) {
    const slot = renderer!.root
      .findAllByType(View)
      .find((node) => typeof node.props.onLayout === 'function')!;
    act(() => slot.props.onLayout({ nativeEvent: { layout: { width } } }));
  }

  function layoutCandidates(widths: Record<string, number>) {
    const probe = renderer!.root.findAllByType(Text).find((node) => node.props.onTextLayout)!;
    const lines = Object.entries(widths).map(([text, width], index) => ({
      text: index === 0 ? text + '\n' : text,
      width,
    }));
    act(() => probe.props.onTextLayout({ nativeEvent: { lines } }));
  }

  test('keeps one measurement paragraph across recycling and ignores widths for the previous labels', () => {
    const render = (labels: string[]) => (
      <MessageFooter.Usage accessibilityLabel="Usage" candidates={labels} onPress={jest.fn()} />
    );
    act(() => {
      renderer = create(render(['Long summary', 'Short']));
    });
    layoutSlot(50);
    layoutCandidates({ 'Long summary': 90, Short: 40 });
    expect(visibleText()).toBe('Short');
    const probe = renderer!.root.findAllByType(Text).find((node) => node.props.onTextLayout)!;
    act(() => renderer!.update(render(['New summary', 'New'])));
    expect(probe.props.children).toBe('New summary\nNew');
    expect(visibleText()).toBe('New summary');
    layoutCandidates({ 'New summary': 100, New: 35 });
    expect(visibleText()).toBe('New');
  });

  test('locks actions and usage onto one non-wrapping row with a fixed-width actions rail', () => {
    act(() => {
      renderer = create(
        <MessageFooter
          actions={<MessageActions testID="actions-rail" />}
          id="msg-1"
          phase="settled"
          usage={
            <MessageFooter.Usage
              accessibilityLabel="27.3k Tokens · 12.4s"
              candidates={['27.3k · 12.4s', '27.3k Tokens', '27.3k']}
              onPress={jest.fn()}
              testID="usage-trigger"
            />
          }
        />,
      );
    });

    const actionsRail = renderer!.root
      .findAllByType(View)
      .find((node) => node.props.testID === 'actions-rail')!;
    expect(actionsRail.props.className).toContain('shrink-0');

    const footerRow = renderer!.root
      .findAllByType(View)
      .find(
        (node) =>
          typeof node.props.className === 'string' &&
          node.props.className.includes('min-h-7') &&
          node.props.className.includes('w-full') &&
          node.props.className.includes('flex-row'),
      )!;
    expect(footerRow.props.className).not.toContain('flex-wrap');

    const usageSlot = renderer!.root
      .findAllByType(View)
      .find(
        (node) =>
          typeof node.props.className === 'string' &&
          node.props.className.includes('min-w-0') &&
          node.props.className.includes('flex-1') &&
          node.props.className.includes('items-end'),
      );
    expect(usageSlot).toBeTruthy();
  });

  test('steps down semantically as available width narrows and upgrades when width widens', () => {
    const onPress = jest.fn();
    act(() => {
      renderer = create(
        <MessageFooter.Usage
          accessibilityHint="Open usage details"
          accessibilityLabel="27.3k Tokens · 1分32秒"
          candidates={['27.3k · 1分32秒', '27.3k Tokens', '27.3k']}
          onPress={onPress}
          testID="usage-trigger"
        />,
      );
    });

    expect(visibleText()).toBe('27.3k · 1分32秒');
    expect(usageButton().props.accessibilityLabel).toBe('27.3k Tokens · 1分32秒');

    layoutSlot(140);
    layoutCandidates({
      '27.3k · 1分32秒': 102,
      '27.3k Tokens': 84,
      '27.3k': 38,
    });
    expect(visibleText()).toBe('27.3k · 1分32秒');

    layoutSlot(90);
    expect(visibleText()).toBe('27.3k Tokens');

    layoutSlot(50);
    expect(visibleText()).toBe('27.3k');

    layoutSlot(30);
    expect(visibleText()).toBeUndefined();
    expect(usageButton().props.size).toBe('xs');
    expect(usageButton().findAllByType('InfoIcon' as never)).toHaveLength(1);
    expect(usageButton().props.accessibilityLabel).toBe('27.3k Tokens · 1分32秒');

    act(() => usageButton().props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);

    layoutSlot(140);
    expect(visibleText()).toBe('27.3k · 1分32秒');
  });

  test('renders an info icon when candidates are empty and retains measured width for late arrivals', () => {
    act(() => {
      renderer = create(
        <MessageFooter.Usage
          accessibilityLabel="Message usage"
          candidates={[]}
          onPress={jest.fn()}
          testID="usage-trigger"
        />,
      );
    });

    expect(visibleText()).toBeUndefined();
    expect(usageButton().props.size).toBe('xs');
    expect(usageButton().findAllByType('InfoIcon' as never)).toHaveLength(1);

    // Slot lays out before late usage arrives; retaining its width lets probes settle immediately.
    layoutSlot(55);
    act(() => {
      renderer!.update(
        <MessageFooter.Usage
          accessibilityLabel="27.3k Tokens · 1分32秒"
          candidates={['27.3k · 1分32秒', '27.3k Tokens', '27.3k']}
          onPress={jest.fn()}
          testID="usage-trigger"
        />,
      );
    });

    layoutCandidates({
      '27.3k · 1分32秒': 102,
      '27.3k Tokens': 84,
      '27.3k': 38,
    });
    expect(visibleText()).toBe('27.3k');
  });

  test('defers actions and usage by one frame on live pending-to-settled transition while reserving row height', () => {
    const queued: FrameRequestCallback[] = [];
    const rafSpy = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      queued.push(cb);
      return queued.length;
    });
    const cancelRafSpy = jest
      .spyOn(globalThis, 'cancelAnimationFrame')
      .mockImplementation(() => {});

    try {
      const renderFooter = (id: string, phase: 'pending' | 'settled') => (
        <MessageFooter
          actions={<MessageActions testID="actions-rail" />}
          id={id}
          phase={phase}
          usage={
            <MessageFooter.Usage
              accessibilityLabel="27.3k Tokens"
              candidates={['27.3k Tokens']}
              onPress={jest.fn()}
              testID="usage-trigger"
            />
          }
        />
      );

      const findActionsRail = () =>
        renderer!.root.findAllByType(View).filter((node) => node.props.testID === 'actions-rail');
      const findUsageTrigger = () =>
        renderer!.root
          .findAllByType('Button' as never)
          .filter((node) => node.props.testID === 'usage-trigger');

      act(() => {
        renderer = create(renderFooter('msg-live', 'pending'));
      });
      expect(findActionsRail()).toHaveLength(0);

      act(() => {
        renderer!.update(renderFooter('msg-live', 'settled'));
      });
      // Outer row reserves min-h-7 immediately, while toolbar/usage mount on the next frame.
      const reservedRow = renderer!.root
        .findAllByType(View)
        .find(
          (node) =>
            typeof node.props.className === 'string' && node.props.className.includes('min-h-7'),
        );
      expect(reservedRow).toBeTruthy();
      expect(findActionsRail()).toHaveLength(0);
      expect(findUsageTrigger()).toHaveLength(0);
      expect(queued).toHaveLength(1);

      act(() => {
        queued.shift()!(16);
      });
      expect(findActionsRail()).toHaveLength(1);
      expect(findUsageTrigger()).toHaveLength(1);

      // Recycled/different row settling synchronously mounts controls without waiting a frame.
      act(() => {
        renderer!.update(renderFooter('msg-other', 'settled'));
      });
      expect(queued).toHaveLength(0);
      expect(findActionsRail()).toHaveLength(1);
      expect(findUsageTrigger()).toHaveLength(1);
    } finally {
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
    }
  });
});
