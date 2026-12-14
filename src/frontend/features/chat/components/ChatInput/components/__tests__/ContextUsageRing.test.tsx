import { type ComponentProps, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentProtocolError } from '@/shared/contracts/agent';
import { createAiFailure } from '@/shared/utils/createAiFailure';

import { deriveContextUsage, resolveContextInputBudget } from '../../utils/contextUsage';
import { ContextUsageRing } from '../ContextUsageRing';

const mockToastShow = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) => {
      if (!values) return key;
      const catalog = jest.requireActual('@/frontend/i18n/locales/en-us.json');
      return catalog[key].replace(/{{(\w+)}}/g, (_: string, name: string) => values[name]);
    },
    i18n: { language: 'en-US' },
  }),
}));
jest.mock(
  '@cherrystudio/app-icons/icons/circle-alert',
  () => (props: object) => jest.requireActual('react').createElement('CircleAlert', props),
);
jest.mock('uniwind', () => ({
  useCSSVariable: () => ['#888', '#0a0', '#fa0', '#f00'],
}));
jest.mock('react-native-svg', () => {
  const React = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement('Svg', props, children),
    Circle: (props: object) => React.createElement('Circle', props),
  };
});
jest.mock('../ContextUsageProgress', () => ({
  ContextUsageProgress: (props: object) =>
    jest.requireActual('react').createElement('ContextUsageProgress', props),
}));
jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const { View: RNView } = jest.requireActual('react-native');
  return {
    CapacityMeter: jest.requireActual('@cherrystudio/ui/components').CapacityMeter,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    AnchoredInfoPopover: ({
      anchor,
      children,
      footer,
      ...props
    }: {
      anchor?: object;
      children?: ReactNode;
      footer?: ReactNode;
    }) =>
      React.createElement(
        'AnchoredInfoPopover',
        { ...props, anchor },
        anchor
          ? [
              React.createElement(
                RNView,
                { key: 'children', testID: 'popover-children' },
                children,
              ),
              React.createElement(RNView, { key: 'footer', testID: 'popover-footer' }, footer),
            ]
          : null,
      ),
    Button: Object.assign(
      ({ children, ...props }: { children?: ReactNode }) =>
        React.createElement('Button', props, children),
      {
        Label: ({ children }: { children?: ReactNode }) =>
          React.createElement('ButtonLabel', null, children),
      },
    ),
    Composer: {
      Action: ({ children, ...props }: { children?: ReactNode }) =>
        React.createElement('ComposerAction', props, children),
    },
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

describe('ContextUsageRing', () => {
  let renderer: ReactTestRenderer | undefined;
  let originalMeasureInWindow: unknown;
  const viewPrototype = (View as unknown as { prototype: Record<string, unknown> }).prototype;
  const capacity = resolveContextInputBudget({ contextWindow: 128_000, maxInputTokens: 100_000 });
  const usage = deriveContextUsage(capacity, 82_000)!;

  beforeEach(() => {
    mockToastShow.mockReset();
    originalMeasureInWindow = viewPrototype.measureInWindow;
    viewPrototype.measureInWindow = (cb: (x: number, y: number, w: number, h: number) => void) =>
      cb(10, 20, 30, 40);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    viewPrototype.measureInWindow = originalMeasureInWindow;
  });

  function openRing(props: Partial<ComponentProps<typeof ContextUsageRing>> = {}) {
    act(() => {
      renderer = create(<ContextUsageRing usage={usage} testID="ring" {...props} />);
    });
    act(() => {
      renderer!.root.findByType('ComposerAction' as never).props.onPress();
    });
  }

  test('uses the effective input limit for the ring and its details', () => {
    openRing();
    const { root } = renderer!;
    expect(root.findByType('ComposerAction' as never).props.accessibilityLabel).toBe(
      'Context usage: 82%. Open details.',
    );
    expect(root.findByType('AnchoredInfoPopover' as never).props.text).toBe(
      'Context usage: 82%. Input limit: 100,000 tokens.',
    );
    const progressArc = root.findByProps({ strokeLinecap: 'round' });
    expect(progressArc.props.strokeDashoffset).toBeCloseTo(2 * Math.PI * 7.5 * 0.18);
  });

  test('shows a distinct failure and retries through the available compaction action', async () => {
    const onCompact = jest.fn(async () => 'compacted' as const);
    openRing({ onCompact, contextStatus: 'compaction-failed' });
    const { root } = renderer!;
    const action = root.findByType('ComposerAction' as never);
    expect(action.props.accessibilityLabel).toContain('chat.compaction.failed');
    expect(action.findByType('CircleAlert' as never)).toBeTruthy();
    expect(root.findByType('AnchoredInfoPopover' as never).props.caption).toBe(
      'chat.compaction.failed',
    );
    expect(root.findByType(Text).props.children).toBe('chat.compaction.failed');
    const button = root.findByProps({ testID: 'chat-compact-context' });
    expect(button.findByType('ButtonLabel' as never).props.children).toBe('common.retry');
    await act(async () => button.props.onPress());
    expect(onCompact).toHaveBeenCalledTimes(1);
  });

  test('shows failure without a retry button when manual compaction is unavailable', () => {
    openRing({ contextStatus: 'compaction-failed' });
    expect(renderer!.root.findByType(Text).props.children).toBe('chat.compaction.failed');
    expect(renderer!.root.findAllByProps({ testID: 'chat-compact-context' })).toHaveLength(0);
  });

  test('places ContextCompactionButton in AnchoredInfoPopover footer outside children', () => {
    openRing({ onCompact: async () => 'unchanged' });
    const popoverChildren = renderer!.root.findByProps({ testID: 'popover-children' });
    const popoverFooter = renderer!.root.findByProps({ testID: 'popover-footer' });
    expect(popoverChildren.findAllByType('ContextUsageProgress' as never)).toHaveLength(1);
    expect(
      popoverChildren.findAllByProps({ testID: 'chat-compact-context' }, { deep: false }),
    ).toHaveLength(0);
    expect(
      popoverFooter.findAllByProps({ testID: 'chat-compact-context' }, { deep: false }),
    ).toHaveLength(1);
  });

  test('closes the popover and reports success when compacted', async () => {
    const onCompact = jest.fn(async () => 'compacted' as const);
    openRing({ onCompact });
    await act(async () => {
      renderer!.root.findByProps({ testID: 'chat-compact-context' }).props.onPress();
    });
    expect(renderer!.root.findByType('AnchoredInfoPopover' as never).props.anchor).toBeUndefined();
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.compaction.compacted_plain',
      variant: 'success',
    });
  });

  test.each([
    ['unchanged', async () => 'unchanged' as const, { label: 'chat.compaction.unchanged' }],
    [
      'unavailable',
      async () => 'unavailable' as const,
      { label: 'chat.compaction.unavailable', variant: 'danger' },
    ],
    [
      'SESSION_BUSY error',
      async () => {
        throw new AgentProtocolError({ code: 'SESSION_BUSY', message: 'busy', retryable: false });
      },
      { label: 'chat.compaction.unavailable' },
    ],
    [
      'quota error',
      async () => {
        throw new AgentProtocolError({
          code: 'EXECUTION_FAILED',
          ...createAiFailure({
            code: 'new_api_error',
            message: 'Insufficient quota',
            retryable: true,
            origin: 'provider',
            context: { statusCode: 403 },
          }),
        });
      },
      { label: 'chat.errorPart.reason.quota', variant: 'danger' },
    ],
    [
      'unknown protocol error',
      async () => {
        throw new AgentProtocolError({
          code: 'EXECUTION_FAILED',
          ...createAiFailure({ code: 'model_error', message: 'Failed', retryable: true }),
        });
      },
      { label: 'chat.compaction.failed', variant: 'danger' },
    ],
    [
      'unexpected error',
      async () => {
        throw new Error('boom');
      },
      { label: 'chat.compaction.failed', variant: 'danger' },
    ],
  ])('reports manual compaction outcome for %s', async (_label, impl, expectedToast) => {
    const onCompact = jest.fn<Promise<'compacted' | 'unchanged' | 'unavailable'>, []>(impl);
    openRing({ onCompact });
    await act(async () => {
      renderer!.root.findByProps({ testID: 'chat-compact-context' }).props.onPress();
    });
    expect(mockToastShow).toHaveBeenCalledWith(expectedToast);
  });

  test('does not show an error toast when compaction is cancelled', async () => {
    const onCompact = jest.fn(async () => {
      throw new AgentProtocolError({ code: 'CANCELLED', message: 'cancelled', retryable: true });
    });
    openRing({ onCompact });
    await act(async () => {
      renderer!.root.findByProps({ testID: 'chat-compact-context' }).props.onPress();
    });
    expect(mockToastShow).not.toHaveBeenCalled();
  });
});
