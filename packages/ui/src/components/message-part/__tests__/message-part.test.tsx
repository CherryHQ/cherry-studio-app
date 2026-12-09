import type { ReactNode } from 'react';
import { AccessibilityInfo, AppState, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessagePart } from '..';
import {
  VisualThemeActivityProvider,
  type VisualThemePack,
  VisualThemeProvider,
} from '../../../visual-theme-contract';
import { formatMessagePartValue, hasMessagePartValue } from '../utils/message-part-value';

let mockBottomSheetProps: Record<string, unknown> = {};

jest.mock(
  '@cherrystudio/app-icons/icons/chevron-down',
  () => jest.requireActual('react-native').View,
);
jest.mock(
  '@cherrystudio/app-icons/icons/chevron-right',
  () => jest.requireActual('react-native').View,
);
jest.mock(
  '@cherrystudio/app-icons/icons/circle-alert',
  () => jest.requireActual('react-native').View,
);
jest.mock('@cherrystudio/app-icons/icons/globe', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return function MockGlobeIcon(props: object) {
    return <MockView {...props} testID="source-globe-icon" />;
  };
});
jest.mock('@cherrystudio/app-icons/icons/languages', () => jest.requireActual('react-native').View);
jest.mock('@cherrystudio/app-icons/icons/square-arrow-out-up-right', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return function MockExternalIcon(props: object) {
    return <MockView {...props} testID="source-external-icon" />;
  };
});
jest.mock('@cherrystudio/app-icons/icons/triangle-alert', () => {
  const { View: MockView } = jest.requireActual('react-native');
  return function MockWarningIcon(props: object) {
    return <MockView {...props} testID="unknown-warning-icon" />;
  };
});

jest.mock('../../background-press/background-press', () => ({
  BackgroundPressExclusion: (props: object) =>
    jest.requireActual('react').createElement(jest.requireActual('react-native').View, props),
}));
jest.mock('../../bottom-sheet', () => {
  const { View } = jest.requireActual('react-native');

  return {
    BottomSheet: ({ children, ...props }: { children: ReactNode }) => {
      mockBottomSheetProps = props;
      return <View {...props}>{children}</View>;
    },
  };
});

jest.mock('../../image', () => {
  const { View } = jest.requireActual('react-native');

  return { Image: View };
});

jest.mock('../../shimmer-text', () => {
  const { Text: MockText } = jest.requireActual('react-native');

  return {
    ShimmerText: ({ children, ...props }: { children: string }) => (
      <MockText {...props} accessibilityHint="shimmer">
        {children}
      </MockText>
    ),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const useSharedValue = (initialValue: number) => {
    const ref = React.useRef({
      get: () => ref.current.value,
      set: (value: number) => {
        ref.current.value = value;
      },
      value: initialValue,
    });
    return ref.current;
  };

  return {
    __esModule: true,
    cancelAnimation: jest.fn(),
    default: { View },
    Easing: { bezier: () => 'bezier', linear: 'linear' },
    ReduceMotion: { System: 'system' },
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => false,
    useSharedValue,
    withRepeat: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: () => void) => callback(),
}));

const findRenderedByTestId = (renderer: ReactTestRenderer, testID: string) =>
  renderer.root.findAllByType(View).filter((node) => node.props.testID === testID);

const findPressableByTestId = (renderer: ReactTestRenderer, testID: string) => {
  const pressable = renderer.root.findAll(
    (node) => node.props?.accessibilityRole === 'button' && node.props.testID === testID,
  )[0];

  if (!pressable) throw new Error(`Pressable ${testID} was not rendered.`);
  return pressable;
};

describe('MessagePart', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockBottomSheetProps = {};
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('opens and closes tool details through the disclosure interface', () => {
    act(() => {
      renderer = create(
        <MessagePart.Tool
          state="complete"
          statusText="3 results"
          testID="search"
          title="Web search"
        >
          <Text>Result details</Text>
        </MessagePart.Tool>,
      );
    });

    expect(renderer!.root.findAllByProps({ testID: 'search-detail' })).toHaveLength(0);
    const trigger = renderer!.root.findByProps({ testID: 'search-trigger' });
    act(() => trigger.props.onPress());

    const detail = renderer!.root.findByProps({ testID: 'search-detail' });
    expect(mockBottomSheetProps.sizes).toEqual(['compact', 'large']);
    expect(renderer!.root.findByProps({ children: 'Result details' })).toBeDefined();

    act(() => detail.props.onClose());
    expect(renderer!.root.findAllByProps({ testID: 'search-detail' })).toHaveLength(0);
  });

  it('opens running reasoning in the shared sheet without an inline disclosure', () => {
    act(() => {
      renderer = create(
        <MessagePart.Reasoning
          detailTitle="Thinking process"
          state="running"
          statusText="Thinking for 1.2s"
          testID="thinking"
        >
          <Text>Live reasoning</Text>
        </MessagePart.Reasoning>,
      );
    });

    expect(findRenderedByTestId(renderer!, 'thinking-detail')).toHaveLength(0);
    act(() => renderer!.root.findByProps({ testID: 'thinking-trigger' }).props.onPress());
    expect(mockBottomSheetProps.size).toBe('large');
    expect(mockBottomSheetProps.title).toBe('Thinking process');
    expect(findRenderedByTestId(renderer!, 'thinking-detail')).toHaveLength(1);
    expect(renderer!.root.findByProps({ children: 'Live reasoning' })).toBeDefined();

    act(() => (mockBottomSheetProps.onClose as () => void)());
    expect(findRenderedByTestId(renderer!, 'thinking-detail')).toHaveLength(0);
  });

  it('keeps an open reasoning sheet when thinking completes', () => {
    const content = (state: 'running' | 'complete') => (
      <MessagePart.Reasoning detailTitle="Thinking process" state={state} statusText="Thinking">
        <Text>Reasoning details</Text>
      </MessagePart.Reasoning>
    );
    act(() => {
      renderer = create(content('running'));
    });
    act(() => renderer!.root.findByProps({ testID: 'reasoning-trigger' }).props.onPress());

    act(() => renderer!.update(content('complete')));

    expect(findRenderedByTestId(renderer!, 'reasoning-detail')).toHaveLength(1);
    expect(renderer!.root.findByProps({ children: 'Reasoning details' })).toBeDefined();
    expect(mockBottomSheetProps.title).toBe('Thinking process');
  });

  it('reopens streaming reasoning before Markdown has reported any layout', () => {
    const content = (text: string) => (
      <MessagePart.Reasoning state="running" statusText="Thinking" testID="thinking">
        {text ? <Text>{text}</Text> : null}
      </MessagePart.Reasoning>
    );
    act(() => {
      renderer = create(content(''));
    });
    const toggle = () =>
      act(() => renderer!.root.findByProps({ testID: 'thinking-trigger' }).props.onPress());
    toggle();
    act(() => (mockBottomSheetProps.onClose as () => void)());
    toggle();
    act(() => renderer!.update(content('Late reasoning result')));

    const detail = findRenderedByTestId(renderer!, 'thinking-detail')[0];
    expect(detail).toBeDefined();
    // No height-zero wrapper or absolute child can keep a delayed native result hidden.
    expect(detail.props.style).toBeUndefined();
    expect(renderer!.root.findByProps({ children: 'Late reasoning result' })).toBeDefined();
    act(() => (mockBottomSheetProps.onClose as () => void)());
    expect(renderer!.root.findAllByProps({ children: 'Late reasoning result' })).toHaveLength(0);
  });

  it('shows the completed process summary while its details are folded', () => {
    const onDisclosureToggle = jest.fn();
    act(() => {
      renderer = create(
        <MessagePart.Process
          onDisclosureToggle={onDisclosureToggle}
          state="complete"
          statusText="16 s"
          testID="process"
          title="2 tool calls"
        >
          <Text>Reasoning and tools</Text>
        </MessagePart.Process>,
      );
    });

    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(0);
    const trigger = findPressableByTestId(renderer!, 'process-trigger');
    expect(trigger.props.accessibilityLabel).toBe('2 tool calls, 16 s');
    act(() => trigger.props.onPress());
    expect(onDisclosureToggle).toHaveBeenCalledTimes(1);
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(1);
    expect(renderer!.root.findByProps({ children: 'Reasoning and tools' })).toBeDefined();
  });

  it('retains an open tool sheet when its expanded process settles', () => {
    const tool = (
      <MessagePart.Tool state="complete" testID="open-tool" title="Tool">
        <Text>Open tool result</Text>
      </MessagePart.Tool>
    );
    const process = (state: 'running' | 'complete') => (
      <MessagePart.Process state={state} expanded title="Process">
        {tool}
      </MessagePart.Process>
    );
    act(() => {
      renderer = create(process('running'));
    });
    expect(findRenderedByTestId(renderer!, 'process')).toHaveLength(1);
    expect(findRenderedByTestId(renderer!, 'process-trigger')).toHaveLength(0);
    act(() => findPressableByTestId(renderer!, 'open-tool-trigger').props.onPress());
    const detail = renderer!.root.findByProps({ children: 'Open tool result' });
    act(() => renderer!.update(process('complete')));
    expect(renderer!.root.findByProps({ children: 'Open tool result' })).toBe(detail);
    expect(findPressableByTestId(renderer!, 'process-trigger')).toBeDefined();
  });

  it('keeps a manually reopened completed process open through later renders', () => {
    const onDisclosureToggle = jest.fn();
    const content = (defaultExpanded: boolean, title: string) => (
      <MessagePart.Process
        defaultExpanded={defaultExpanded}
        onDisclosureToggle={onDisclosureToggle}
        state="complete"
        title={title}
      >
        <Text>Process details</Text>
      </MessagePart.Process>
    );
    act(() => {
      renderer = create(content(false, 'Took 16s'));
    });
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(0);
    act(() => renderer!.root.findByProps({ testID: 'process-trigger' }).props.onPress());

    act(() => renderer!.update(content(false, 'Took 17s')));
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(1);
    act(() => renderer!.update(content(true, 'Took 17s')));
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(1);
    expect(onDisclosureToggle).toHaveBeenCalledTimes(1);
  });

  it('uses compact status rows only inside an expanded process', () => {
    act(() => {
      renderer = create(
        <>
          <MessagePart.Tool state="complete" testID="standalone-tool" title="Standalone tool">
            <Text>Standalone details</Text>
          </MessagePart.Tool>
          <MessagePart.Process state="complete" testID="process" title="Took 16s">
            <MessagePart.Tool state="complete" testID="nested-tool" title="Nested tool">
              <Text>Nested details</Text>
            </MessagePart.Tool>
          </MessagePart.Process>
        </>,
      );
    });

    const standaloneTrigger = findPressableByTestId(renderer!, 'standalone-tool-trigger');
    const processTrigger = findPressableByTestId(renderer!, 'process-trigger');
    expect(standaloneTrigger.props.className).toContain('min-h-10');
    expect(standaloneTrigger.props.hitSlop).toBe(4);
    expect(processTrigger.props.className).toContain('min-h-10');

    act(() => processTrigger.props.onPress());

    const nestedTrigger = findPressableByTestId(renderer!, 'nested-tool-trigger');
    expect(nestedTrigger.props.className).toContain('min-h-8');
    expect(nestedTrigger.props.hitSlop).toBe(6);
  });

  it('shimmers the running tool title without removing its status text', () => {
    act(() => {
      renderer = create(
        <MessagePart.Tool
          state="running"
          statusText="Searching"
          testID="searching"
          title="Cherry Studio"
        >
          <Text>Waiting for results</Text>
        </MessagePart.Tool>,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'searching-running-title' })).toBeDefined();
    expect(renderer!.root.findByProps({ children: 'Searching' })).toBeDefined();
  });

  it('keeps the running status and details usable without a continuous title animation', () => {
    act(() => {
      renderer = create(
        <MessagePart.Tool
          state="running"
          statusText="Generating file content"
          testID="streaming-file"
          title="Write file"
          titleAnimation="none"
        >
          <Text>File details</Text>
        </MessagePart.Tool>,
      );
    });

    expect(renderer!.root.findAllByProps({ accessibilityHint: 'shimmer' })).toHaveLength(0);
    const trigger = findPressableByTestId(renderer!, 'streaming-file-trigger');
    expect(trigger.props.accessibilityLabel).toBe('Write file, Generating file content');
    act(() => trigger.props.onPress());
    expect(renderer!.root.findByProps({ children: 'File details' })).toBeDefined();
  });

  it('keeps tool groups collapsed while running and after completion until pressed', () => {
    const steps = (
      <>
        <Text>step one</Text>
        <Text>step two</Text>
      </>
    );
    act(() => {
      renderer = create(
        <MessagePart.ToolGroup state="running" testID="group" title="Working with tools…">
          {steps}
        </MessagePart.ToolGroup>,
      );
    });

    expect(findRenderedByTestId(renderer!, 'group-steps')).toHaveLength(0);
    expect(renderer!.root.findByProps({ accessibilityHint: 'shimmer' }).props.children).toBe(
      'Working with tools…',
    );

    act(() => {
      renderer!.update(
        <MessagePart.ToolGroup state="complete" testID="group" title="Used 2 tools">
          {steps}
        </MessagePart.ToolGroup>,
      );
    });

    expect(findRenderedByTestId(renderer!, 'group-steps')).toHaveLength(0);
    act(() => renderer!.root.findByProps({ testID: 'group-trigger' }).props.onPress());
    expect(findRenderedByTestId(renderer!, 'group-steps')).toHaveLength(1);
  });

  it('keeps a manually opened tool group open after completion', () => {
    act(() => {
      renderer = create(
        <MessagePart.ToolGroup
          state="running"
          statusText="1 failed"
          statusTone="danger"
          testID="group"
          title="Working with tools…"
        >
          <Text>step</Text>
        </MessagePart.ToolGroup>,
      );
    });

    act(() => renderer!.root.findByProps({ testID: 'group-trigger' }).props.onPress());
    expect(findRenderedByTestId(renderer!, 'group-steps')).toHaveLength(1);
    expect(renderer!.root.findByProps({ children: '1 failed' }).props.className).toContain(
      'text-error',
    );
    act(() => {
      renderer!.update(
        <MessagePart.ToolGroup state="complete" testID="group" title="2 operations">
          <Text>step</Text>
          <Text>second step</Text>
        </MessagePart.ToolGroup>,
      );
    });
    expect(findRenderedByTestId(renderer!, 'group-steps')).toHaveLength(1);
  });

  it('renders dynamic statusText nodes with tabular-nums and falls back to title for accessibilityLabel', () => {
    function DynamicElapsed() {
      return 'Elapsed 3s';
    }

    act(() => {
      renderer = create(
        <MessagePart.ToolGroup
          state="running"
          statusText={<DynamicElapsed />}
          testID="group"
          title="Working with tools…"
        >
          <Text>step</Text>
        </MessagePart.ToolGroup>,
      );
    });

    const trigger = renderer!.root.findByProps({ testID: 'group-trigger' });
    expect(trigger.props.accessibilityLabel).toBe('Working with tools…');
    const statusTextNode = trigger
      .findAllByType(Text)
      .find((node) => node.props.className?.includes('tabular-nums'));
    expect(statusTextNode).toBeDefined();
    expect(statusTextNode!.findByType(DynamicElapsed)).toBeDefined();
  });

  it('opens an uncontrolled completed process by default and lets the reader toggle it', () => {
    act(() => {
      renderer = create(
        <MessagePart.Process
          defaultExpanded
          state="complete"
          title="Thinking process"
          testID="process"
        >
          <Text>Opened tool history</Text>
        </MessagePart.Process>,
      );
    });
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(1);
    act(() => renderer!.root.findByProps({ testID: 'process-trigger' }).props.onPress());
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(0);
    act(() => renderer!.root.findByProps({ testID: 'process-trigger' }).props.onPress());
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(1);
  });

  it('requests controlled process changes and waits for the parent to update expanded', () => {
    const onDisclosureToggle = jest.fn();
    const onExpandedChange = jest.fn();
    const renderProcess = (expanded: boolean) => (
      <MessagePart.Process
        defaultExpanded
        expanded={expanded}
        onDisclosureToggle={onDisclosureToggle}
        onExpandedChange={onExpandedChange}
        state="complete"
        testID="process"
        title="Thinking process"
      >
        <Text>Tool history</Text>
      </MessagePart.Process>
    );

    act(() => {
      renderer = create(renderProcess(false));
    });
    const trigger = findPressableByTestId(renderer!, 'process-trigger');
    expect(trigger.props.accessibilityState.expanded).toBe(false);
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(0);
    act(() => trigger.props.onPress());
    expect(onDisclosureToggle).toHaveBeenCalledTimes(1);
    expect(onExpandedChange).toHaveBeenNthCalledWith(1, true);
    expect(trigger.props.accessibilityState.expanded).toBe(false);

    act(() => renderer!.update(renderProcess(true)));
    expect(trigger.props.accessibilityState.expanded).toBe(true);
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(1);
    act(() => trigger.props.onPress());
    expect(onDisclosureToggle).toHaveBeenCalledTimes(2);
    expect(onExpandedChange).toHaveBeenNthCalledWith(2, false);
    expect(trigger.props.accessibilityState.expanded).toBe(true);
    act(() => renderer!.update(renderProcess(false)));
    expect(findRenderedByTestId(renderer!, 'process-detail')).toHaveLength(0);
  });

  it('renders the pending response as an active, accessible status row', () => {
    act(() => {
      renderer = create(
        <MessagePart.Pending accessibilityLabel="Waiting for response" testID="pending" />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'pending' })).toBeDefined();
    expect(
      renderer!.root.findByProps({
        accessibilityLabel: 'Waiting for response',
        accessibilityRole: 'progressbar',
      }),
    ).toHaveProperty('props.accessibilityState.busy', true);
    expect(renderer!.root.findByProps({ children: '\u00A0' })).toBeDefined();
  });

  it('shows the waiting reason alongside the progress indicator', () => {
    act(() => {
      renderer = create(
        <MessagePart.Pending accessibilityLabel="Waiting" reason="Reading files" />,
      );
    });
    expect(renderer!.root.findByProps({ accessibilityHint: 'shimmer' }).props.children).toBe(
      'Reading files',
    );
    expect(
      renderer!.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel,
    ).toBe('Waiting');
  });

  it('keeps the placeholder action accessible without announcing decorative dots twice', () => {
    const onPress = jest.fn();
    act(() => {
      renderer = create(<MessagePart.Placeholder label="Reading files" onPress={onPress} />);
    });
    expect(renderer!.root.findAllByProps({ accessibilityRole: 'progressbar' })).toHaveLength(0);
    const link = renderer!.root.findByProps({ accessibilityRole: 'link' });
    expect(link.props.accessibilityLabel).toBe('Reading files');
    act(() => link.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('syncs live Reduce Motion on mount before keeping the thinking orb active', async () => {
    const mockIsReduceMotionEnabled = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const pack: VisualThemePack = {
      id: 'living-light',
      surfaces: {
        thinking: () => <View testID="thinking-orb" />,
      },
    };

    await act(async () => {
      renderer = create(
        <VisualThemeProvider pack={pack}>
          <MessagePart.Pending accessibilityLabel="Waiting for response" testID="pending" />
        </VisualThemeProvider>,
      );
      await Promise.resolve();
    });

    expect(mockIsReduceMotionEnabled).toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ testID: 'thinking-orb' })).toHaveLength(0);
    mockIsReduceMotionEnabled.mockRestore();
  });

  it('keeps thinking orb mounted when paused and pauses shimmer/beat dots coherently', async () => {
    const previousAppState = AppState.currentState;
    (AppState as { currentState: string }).currentState = 'active';
    const mockIsReduceMotionEnabled = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false);
    const pack: VisualThemePack = {
      id: 'living-light',
      surfaces: {
        thinking: ({ paused }) => <View testID={`thinking-orb-${String(paused)}`} />,
      },
    };

    await act(async () => {
      renderer = create(
        <VisualThemeProvider pack={pack}>
          <VisualThemeActivityProvider paused={false}>
            <MessagePart.Pending
              accessibilityLabel="Waiting for response"
              paused={false}
              testID="pending"
            />
            <MessagePart.ToolGroup state="running" testID="tools" title="Searching">
              {null}
            </MessagePart.ToolGroup>
          </VisualThemeActivityProvider>
        </VisualThemeProvider>,
      );
      await Promise.resolve();
    });

    expect(findRenderedByTestId(renderer!, 'thinking-orb-false')).toHaveLength(2);
    expect(renderer!.root.findByProps({ accessibilityHint: 'shimmer' }).props.active).toBe(true);

    act(() => {
      renderer!.update(
        <VisualThemeProvider pack={pack}>
          <VisualThemeActivityProvider paused>
            <MessagePart.Pending
              accessibilityLabel="Waiting for response"
              paused={false}
              testID="pending"
            />
            <MessagePart.ToolGroup state="running" testID="tools" title="Searching">
              {null}
            </MessagePart.ToolGroup>
          </VisualThemeActivityProvider>
        </VisualThemeProvider>,
      );
    });

    expect(findRenderedByTestId(renderer!, 'thinking-orb-true')).toHaveLength(2);
    expect(renderer!.root.findByProps({ accessibilityHint: 'shimmer' }).props.active).toBe(false);

    mockIsReduceMotionEnabled.mockRestore();
    (AppState as { currentState: typeof previousAppState }).currentState = previousAppState;
  });

  it('renders an unknown part as a compact warning without exposing its type', () => {
    act(() => {
      renderer = create(<MessagePart.Unknown label="Unknown Part" testID="unknown" />);
    });

    const warning = renderer!.root.findAllByProps({ testID: 'unknown' }).at(-1);
    expect(warning?.props.accessibilityLabel).toBe('Unknown Part');
    expect(warning?.props.className).toBe(
      'flex-row items-center gap-2 rounded-lg border border-warning-border bg-warning-subtle p-3',
    );
    expect(renderer!.root.findByProps({ testID: 'unknown-warning-icon' }).props.className).toBe(
      'size-4 shrink-0 text-warning-subtle-foreground',
    );
    expect(renderer!.root.findByProps({ children: 'Unknown Part' }).props.className).toBe(
      'text-base text-warning-subtle-foreground',
    );
  });

  it('keeps the source URL hidden while passing it to the caller', () => {
    const onPress = jest.fn();

    act(() => {
      renderer = create(
        <MessagePart.Source
          label="Cherry Studio"
          onPress={onPress}
          url="https://www.cherry-ai.com/docs"
        />,
      );
    });

    expect(renderer!.root.findAllByProps({ children: 'cherry-ai.com' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ children: 'Cherry Studio' })).toBeDefined();
    expect(renderer!.root.findByProps({ testID: 'source-globe-icon' }).props.className).toBe(
      'size-4 shrink-0 text-foreground',
    );
    expect(renderer!.root.findByProps({ testID: 'source-external-icon' }).props.className).toBe(
      'size-4 shrink-0 text-foreground',
    );
    act(() => renderer!.root.findByProps({ accessibilityRole: 'link' }).props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledWith('https://www.cherry-ai.com/docs');
  });

  it('keeps status rows accessible and invokes their action once', () => {
    const onPress = jest.fn();

    act(() => {
      renderer = create(
        <MessagePart.Status accessibilityLabel="Thinking" onPress={onPress}>
          <Text>Thinking</Text>
        </MessagePart.Status>,
      );
    });

    const status = renderer!.root.findByProps({ accessibilityRole: 'button' });
    expect(status.props.accessibilityLabel).toBe('Thinking');
    act(() => status.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('turns the error block into a button only when it opens details', () => {
    act(() => {
      renderer = create(<MessagePart.Error message="Could not complete." title="Quota exceeded" />);
    });
    expect(renderer!.root.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
    expect(
      renderer!.root.findByProps({
        className: 'gap-1.5 rounded-lg border border-error-border bg-error-subtle p-3',
      }),
    ).toBeDefined();
    expect(renderer!.root.findByProps({ children: 'Quota exceeded' }).props.className).toContain(
      'text-error-subtle-foreground',
    );
    expect(renderer!.root.findByProps({ children: 'Could not complete.' }).props.className).toBe(
      'text-base text-error-subtle-foreground',
    );

    const onPress = jest.fn();
    act(() => {
      renderer = create(
        <MessagePart.Error
          accessibilityHint="Opens the error details."
          message="Could not complete."
          onPress={onPress}
          title="Quota exceeded"
        />,
      );
    });

    const block = renderer!.root.findByProps({ accessibilityRole: 'button' });
    expect(block.props.accessibilityLabel).toBe('Quota exceeded, Could not complete.');
    expect(block.props.accessibilityHint).toBe('Opens the error details.');
    act(() => block.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('message part values', () => {
  it('preserves valid and invalid nested dates in the bounded JSON preview', () => {
    const data = { dates: [new Date('2026-12-09T08:00:00Z'), new Date(NaN)] };
    expect(formatMessagePartValue(data, 200, 'json')).toBe(JSON.stringify(data, null, 2));
  });

  it('formats structured values and reports empty values', () => {
    expect(formatMessagePartValue({ answer: 42 })).toBe('{\n  "answer": 42\n}');
    expect(formatMessagePartValue('abcdef', 3)).toBe('abc\n... truncated (6 chars)');
    expect(hasMessagePartValue(undefined)).toBe(false);
    expect(hasMessagePartValue({ answer: 42 })).toBe(true);
  });
});
