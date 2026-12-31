import { ReadingProvider } from '@ui/components/navigation-dock/reading-provider';
import { ProgressiveBlur } from '@ui/components/progressive-blur';
import { ConversationFrame } from '@ui/layout/conversation-frame';
import { NavigationReadingContext } from '@ui/layout/reading-dock';
import { type ContextType, Profiler, useEffect } from 'react';
import { Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ComposerClearance, ComposerDock } from '../components/composer-dock';
import { ComposerEditor } from '../components/composer-editor';
import { ComposerExpansion, useComposerExpansion } from '../components/composer-expansion';
import { useComposerDockLayout } from '../hooks/use-composer-dock-layout';

let mockBottomInset = 34;
let mockKeyboardMaxHeight = 300;
let mockKeyboardProgress = 1;
const mockReactions: (() => void)[] = [];
let mockExpansion: ReturnType<typeof useComposerExpansion> = null;

let mockNativeHeights: { dock?: number; editor?: number } | undefined;
let mockFinishMorph: ((finished?: boolean) => void) | undefined;
let mockMorphStart: number | undefined;

jest.mock('@cherrystudio/app-icons/icons/maximize-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/minimize-2', () => () => null);
jest.mock('../components/composer-expansion', () => {
  const expansion = jest.requireActual<typeof import('../components/composer-expansion')>(
    '../components/composer-expansion',
  );
  return {
    ...expansion,
    ComposerExpansionBackground: () => null,
    ComposerExpansionMeasure: ({ children }: { children?: unknown }) => children,
    useComposerExpansion: () => expansion.useComposerExpansion() ?? mockExpansion,
  };
});

jest.mock('@ui/components/button/use-button-reduced-motion', () => ({
  useButtonReducedMotion: () => false,
}));

let mockNativeEdge: 'system' | 'glass' | undefined;
jest.mock('../../../../../../modules/liquid-material', () => ({
  LiquidBackdropHostView: 'LiquidBackdropHostView',
  LiquidGlassSurfaceView: 'LiquidGlassSurfaceView',
  LiquidScrollEdgeEffectView: 'LiquidScrollEdgeEffectView',
  liquidMaterialCapabilities: {
    get supportsNativeScrollEdgeEffects() {
      return mockNativeEdge === 'system';
    },
    get supportsAndroidGpuMaterial() {
      return mockNativeEdge === 'glass';
    },
  },
}));

let mockGlassAvailable = false;
jest.mock('expo-glass-effect', () => {
  const React = jest.requireActual('react');
  return {
    GlassView: ({ children, ...props }: { children?: unknown }) =>
      React.createElement('GlassView', props, children),
    isGlassEffectAPIAvailable: () => mockGlassAvailable,
    isLiquidGlassAvailable: () => mockGlassAvailable,
  };
});

jest.mock('expo-linear-gradient', () => {
  const { createElement } = jest.requireActual('react');
  return {
    LinearGradient: (props: object) => createElement('LinearGradient', props),
  };
});

const createDefaultResolvedClasses = (): Record<string, { backgroundColor?: string }> => ({
  'bg-background': { backgroundColor: '#f5f5f5' },
  'bg-background/0': { backgroundColor: 'rgba(245, 245, 245, 0)' },
  'bg-chat-background': { backgroundColor: '#f9f9f9' },
  'bg-chat-background/0': { backgroundColor: 'rgba(249, 249, 249, 0)' },
});
let mockResolvedClasses = createDefaultResolvedClasses();

jest.mock('uniwind', () => ({
  useCSSVariable: (names: string[]) => names.map(() => '#000000'),
  useResolveClassNames: (className: string) => mockResolvedClasses[className] ?? {},
  useUniwind: () => ({ theme: 'light' }),
  withUniwind: (component: unknown) => component,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: mockBottomInset, left: 0, right: 0, top: 0 }),
}));

// An open keyboard whose height can vary by test case.
jest.mock('react-native-keyboard-controller', () => ({
  useReanimatedKeyboardAnimation: () => ({
    height: { get: () => -mockKeyboardMaxHeight * mockKeyboardProgress },
    progress: { get: () => mockKeyboardProgress },
  }),
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: () => 'settle', ease: 'ease', inOut: (easing: unknown) => easing },
  Extrapolation: { CLAMP: 'clamp' },
  ReduceMotion: { Never: 'never', System: 'system' },
  interpolate: (value: number, [inStart, inEnd]: number[], [outStart, outEnd]: number[]) => {
    const ratio =
      inEnd === inStart ? 0 : Math.min(1, Math.max(0, (value - inStart) / (inEnd - inStart)));
    return outStart + (outEnd - outStart) * ratio;
  },
  runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  useAnimatedRef: () => jest.requireActual<typeof import('react')>('react').useRef(null),
  measure: ({ current }: { current: { props: { style?: ViewStyle } } | null }) => {
    if (!current || !mockNativeHeights) return null;
    const key = current.props.style?.paddingBottom === undefined ? 'editor' : 'dock';
    const height = mockNativeHeights[key];
    return height === undefined ? null : { height };
  },
  useAnimatedReaction: <T,>(prepare: () => T, react: (value: T, previous: T | null) => void) => {
    const { useRef } = jest.requireActual<typeof import('react')>('react');
    const index = useRef<number | undefined>(undefined);
    index.current ??= mockReactions.length;
    const previous = useRef<T | null>(null);
    const evaluate = () => {
      const next = prepare();
      react(next, previous.current);
      previous.current = next;
    };
    mockReactions[index.current] = evaluate;
    evaluate();
  },
  useDerivedValue: (factory: () => unknown) => ({ get: factory }),
  useAnimatedStyle: (factory: () => object) => factory(),
  useReducedMotion: () => false,
  useSharedValue: <T,>(initialValue: T) => {
    const { useRef } = jest.requireActual('react');
    return useRef({
      get() {
        return typeof this.value === 'function' ? this.value() : this.value;
      },
      set(nextValue: T) {
        this.value = nextValue;
      },
      value: initialValue,
    }).current;
  },
  withSpring: (value: number) => value,
  withTiming: (target: number, _config: unknown, complete?: (finished: boolean) => void) => {
    if (!complete) return target;
    mockFinishMorph?.(false);
    if (mockMorphStart === target) {
      complete(true);
      return target;
    }
    let progress = mockMorphStart ?? 0.5;
    mockFinishMorph = (finished = true) => {
      mockFinishMorph = undefined;
      if (finished) progress = target;
      complete(finished);
    };
    return () => progress;
  },
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: () => void) => callback(),
}));

type DockLayout = ReturnType<typeof useComposerDockLayout>;

const cell = <T,>(value: T) =>
  ({
    value,
    get() {
      return this.value;
    },
    set(next: T) {
      this.value = next;
    },
  }) as SharedValue<T>;

function compactExpansion(
  progress = cell(0),
  overrides: Partial<NonNullable<typeof mockExpansion>['meta']> = {},
): NonNullable<typeof mockExpansion> {
  return {
    actions: { collapse: jest.fn(), expand: jest.fn(), resizeContent: jest.fn() },
    meta: {
      accessoriesCompactHeight: cell(0),
      accessoriesLiveHeight: cell(0),
      accessoryLift: cell(0),
      compactRef: Object.assign(jest.fn(), { current: null, observe: jest.fn() }),
      compactDockHeight: cell(0),
      contentInset: cell(0),
      dockLift: cell(0),
      editorMorphing: cell(false),
      pendingEditorGrowth: cell(0),
      editorMorphShift: cell(0),
      extraBottomOffset: cell(0),
      extraHeight: cell(0),
      hasAccessoriesRow: cell(false),
      isPresentedSignal: cell(false),
      keyboardFlightDelta: cell(0),
      keyboardTrackingEnabled: cell(true),
      progress,
      sheetOffset: cell(0),
      ...overrides,
    },
    state: { isExpanded: false, isPresented: false },
  };
}

function conversationDock(surface: 'default' | 'sheet', hidden = false, floor?: 'conversation') {
  return (
    <ConversationFrame renderHeader={() => null} surface={surface}>
      <ConversationFrame.Content>
        <View />
      </ConversationFrame.Content>
      <ConversationFrame.Controls composerHidden={hidden}>
        <ComposerDock layoutMode="expandable-overlay" surface={floor}>
          <View />
        </ComposerDock>
      </ConversationFrame.Controls>
    </ConversationFrame>
  );
}

let dockLayout: DockLayout | undefined;

function DockLayoutProbe() {
  const currentLayout = useComposerDockLayout();

  useEffect(() => {
    dockLayout = currentLayout;
  }, [currentLayout]);

  return null;
}

describe('Composer.Dock', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockNativeHeights = undefined;
    mockFinishMorph = undefined;
    mockMorphStart = undefined;
    mockNativeEdge = undefined;
    mockGlassAvailable = false;
    mockReactions.length = 0;
    mockBottomInset = 34;
    mockKeyboardMaxHeight = 300;
    mockKeyboardProgress = 1;
    mockExpansion = null;
    mockResolvedClasses = createDefaultResolvedClasses();
    dockLayout = undefined;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('shares the row only with a resting chat editor and leaves the transcript inset intact', () => {
    mockKeyboardProgress = 0;
    const compactDockHeight = cell(126);
    const dockLift = cell(0);
    const contentInset = cell(0);
    mockExpansion = compactExpansion(cell(0), { compactDockHeight, dockLift, contentInset });
    const editingActive = cell(false);
    let reading!: NonNullable<ContextType<typeof NavigationReadingContext>>;
    const renderDock = (hasDraft = false, hidden = false) => (
      <ReadingProvider enabled expandLabel="Show menu">
        <NavigationReadingContext.Consumer>
          {(value) => {
            reading = value!;
            return null;
          }}
        </NavigationReadingContext.Consumer>
        <ConversationFrame navigationFocused renderHeader={() => null}>
          <ConversationFrame.Controls composerHidden={hidden}>
            <ComposerDock
              extraBottomOffset={38}
              layoutMode="expandable-overlay"
              readingPolicy={{ editingActive, hasDraft }}
            />
          </ConversationFrame.Controls>
        </ConversationFrame>
      </ReadingProvider>
    );
    const flush = () => {
      // Publish availability and drive the provider, then project progress onto the lift.
      mockReactions.forEach((run) => run());
      mockReactions.forEach((run) => run());
    };
    act(() => {
      renderer = create(renderDock());
    });
    reading.actions.requestCollapse();
    act(flush);
    expect(reading.progress.get()).toBe(1);
    expect(dockLift.get()).toBe(-58);
    expect(contentInset.get()).toBe(126);
    editingActive.set(true);
    act(flush);
    expect(reading.progress.get()).toBe(0);
    expect(dockLift.get()).toBe(0);
    editingActive.set(false);
    act(flush);
    expect(reading.progress.get()).toBe(1);
    compactDockHeight.set(166);
    act(flush);
    expect(reading.progress.get()).toBe(0);

    compactDockHeight.set(126);
    act(() => renderer!.update(renderDock(true)));
    reading.actions.requestCollapse();
    act(flush);
    expect(reading.progress.get()).toBe(0);
    act(() => renderer!.update(renderDock()));
    act(flush);
    expect(reading.progress.get()).toBe(0);
    reading.actions.requestCollapse();
    act(flush);
    expect(reading.progress.get()).toBe(1);
    reading.actions.expand();
    act(flush);
    expect(reading.progress.get()).toBe(0);
    reading.actions.requestCollapse();
    act(flush);
    act(() => renderer!.update(renderDock(false, true)));
    expect(reading.progress.get()).toBe(0);
    act(() => renderer!.update(renderDock()));
    act(flush);
    expect(reading.progress.get()).toBe(0);
  });

  it('keeps the conversation floor transparent when the native glass surface is available', () => {
    mockGlassAvailable = true;
    act(() => {
      renderer = create(
        <ComposerDock surface="conversation">
          <View testID="content" />
        </ComposerDock>,
      );
    });
    expect(renderer!.root.findAllByProps({ testID: 'composer-dock-fade' })).toHaveLength(0);
  });

  it('uses the native bottom edge only for the visible full-screen composer', () => {
    mockExpansion = compactExpansion();
    mockNativeEdge = 'system';
    act(() => {
      renderer = create(conversationDock('default'));
    });
    const edges = () =>
      renderer!.root.findAllByProps({ testID: 'conversation-system-edge' }, { deep: false });
    expect(edges()).toHaveLength(1);
    expect(renderer!.root.findAllByProps({ testID: 'composer-dock-fade' })).toHaveLength(0);
    act(() => renderer!.update(conversationDock('default', true)));
    expect(edges()).toHaveLength(0);
    act(() => renderer!.update(conversationDock('sheet')));
    expect(edges()).toHaveLength(0);
  });

  it('restores the requested conversation floor when the GPU backdrop is unavailable', () => {
    mockExpansion = compactExpansion();
    mockNativeEdge = 'glass';
    act(() => {
      renderer = create(conversationDock('default', false, 'conversation'));
    });
    const floors = () =>
      renderer!.root.findAllByProps({ testID: 'composer-dock-floor' }, { deep: false });
    expect(floors()).toHaveLength(0);
    mockNativeEdge = undefined;
    act(() => renderer!.update(conversationDock('default', false, 'conversation')));
    expect(floors()).toHaveLength(1);
  });

  it('omits the page floor inside a ProgressiveBlur.Scope when Android GPU glass is available', () => {
    mockExpansion = compactExpansion();
    mockNativeEdge = 'glass';
    const pageDock = () => (
      <ProgressiveBlur.Scope>
        <ComposerDock layoutMode="expandable-overlay" surface="page">
          <View />
        </ComposerDock>
      </ProgressiveBlur.Scope>
    );
    act(() => {
      renderer = create(pageDock());
    });
    const floors = () =>
      renderer!.root.findAllByProps({ testID: 'composer-dock-floor' }, { deep: false });
    expect(floors()).toHaveLength(0);
    mockNativeEdge = undefined;
    act(() => renderer!.update(pageDock()));
    expect(floors()).toHaveLength(1);
    expect(floors()[0]!.props.className).toBe('bg-background');
  });

  it('keeps the page floor outside a ProgressiveBlur.Scope even when Android GPU glass is supported', () => {
    mockExpansion = compactExpansion();
    mockNativeEdge = 'glass';
    act(() => {
      renderer = create(
        <ComposerDock layoutMode="expandable-overlay" surface="page">
          <View />
        </ComposerDock>,
      );
    });
    const floors = renderer!.root.findAllByProps(
      { testID: 'composer-dock-floor' },
      { deep: false },
    );
    expect(floors).toHaveLength(1);
    expect(floors[0]!.props.className).toBe('bg-background');
  });

  it('applies safe-area geometry, keyboard offset, and measured height', () => {
    const onHeightChange = jest.fn();
    const onLayout = jest.fn();

    act(() => {
      renderer = create(
        <ComposerDock onHeightChange={onHeightChange} onLayout={onLayout}>
          <View testID="content" />
        </ComposerDock>,
      );
    });

    const container = renderer!.root.findByProps({ pointerEvents: 'box-none' });
    const layoutEvent = { nativeEvent: { layout: { height: 126 } } };

    // A stationary native wrapper would clip the lifted input under Android's blur target.
    // The open keyboard lifts the dock by its height less the safe area it already covers.
    expect(container.props.style).toEqual([
      { paddingBottom: 38, paddingHorizontal: 16 },
      { transform: [{ translateY: -274 }] },
    ]);

    act(() => container.props.onLayout(layoutEvent));

    expect(onHeightChange).toHaveBeenCalledWith(126);
    expect(onLayout).toHaveBeenCalledWith(layoutEvent);
  });

  it('keeps the navigation clearance while another input owns an open keyboard', () => {
    act(() => {
      renderer = create(<ComposerDock keyboardTracking={cell(false)} extraBottomOffset={42} />);
    });
    const dock = renderer!.root.findByProps({ pointerEvents: 'box-none' });
    expect(StyleSheet.flatten(dock.props.style)).toMatchObject({
      paddingBottom: 80,
      transform: [{ translateY: 0 }],
    });
  });

  it('reserves the minimum dock height and tracks live height updates', () => {
    act(() => {
      renderer = create(<DockLayoutProbe />);
    });

    expect(dockLayout).toMatchObject({
      contentBottomInset: 150,
      inputHeight: 126,
      keyboardOffset: 26,
    });
    expect(dockLayout?.inputHeightShared.value).toBe(126);

    act(() => dockLayout?.handleInputHeightChange(140.2));

    expect(dockLayout).toMatchObject({ contentBottomInset: 165, inputHeight: 141 });
    expect(dockLayout?.inputHeightShared.value).toBe(140.2);

    act(() => dockLayout?.handleInputHeightChange(20));

    expect(dockLayout).toMatchObject({ contentBottomInset: 150, inputHeight: 126 });
    expect(dockLayout?.inputHeightShared.value).toBe(20);
  });

  it('uses minimum padding when the device has no bottom inset', () => {
    mockBottomInset = 0;

    act(() => {
      renderer = create(
        <ComposerDock onHeightChange={jest.fn()}>
          <View />
        </ComposerDock>,
      );
    });

    expect(renderer!.root.findByProps({ pointerEvents: 'box-none' }).props.style).toEqual([
      { paddingBottom: 12, paddingHorizontal: 16 },
      { transform: [{ translateY: -300 }] },
    ]);
  });

  it('follows the keyboard only while its tracking cell is on', () => {
    const keyboardTracking = cell(false);
    const renderDock = () => (
      <ComposerDock keyboardTracking={keyboardTracking}>
        <View />
      </ComposerDock>
    );
    const translateY = () =>
      renderer!.root.findByProps({ pointerEvents: 'box-none' }).props.style[1].transform[0]
        .translateY;

    act(() => {
      renderer = create(renderDock());
    });
    expect(translateY()).toBe(0);

    keyboardTracking.set(true);
    // This mock evaluates animated styles on render; on device the UI thread reads the cell.
    act(() => renderer!.update(renderDock()));
    expect(translateY()).toBe(-274);
  });

  it('can participate in parent flow without measuring its animated height', () => {
    act(() => {
      renderer = create(
        <ComposerDock layoutMode="flow">
          <View />
        </ComposerDock>,
      );
    });

    const container = renderer!.root.findByProps({ pointerEvents: 'box-none' });
    expect(container.props.className).toBe('z-10 shrink-0');
    expect(container.props.onLayout).toBeUndefined();
  });

  it('publishes overlay space without rerendering and keeps it while the resting background fades', () => {
    const contentInset = cell(0);
    const progress = cell(0);
    mockExpansion = compactExpansion(progress, {
      contentInset,
      keyboardTrackingEnabled: cell(false),
    });
    const onRender = jest.fn();
    const onHeightChange = jest.fn();
    const renderDock = () => (
      <Profiler id="dock" onRender={onRender}>
        <ComposerDock
          surface="conversation"
          layoutMode="expandable-overlay"
          onHeightChange={onHeightChange}
        >
          <View testID="editor" />
        </ComposerDock>
      </Profiler>
    );
    act(() => {
      renderer = create(renderDock());
    });
    // A dock without a tracking cell always follows, and the expansion rides the same keyboard.
    expect(mockExpansion.meta.keyboardTrackingEnabled.get()).toBe(true);
    onRender.mockClear();
    const layoutNode = () =>
      renderer!.root
        .findAllByProps({ pointerEvents: 'box-none' })
        .find((node) => typeof node.props.onLayout === 'function')!;
    for (const height of [100, 110, 125, 148]) {
      act(() =>
        layoutNode().props.onLayout({
          nativeEvent: { layout: { height } },
        }),
      );
    }
    act(() => mockReactions.forEach((reaction) => reaction()));
    expect(contentInset.get()).toBe(148);
    expect(onRender).not.toHaveBeenCalled();
    const restingBackground = () => renderer!.root.findByProps({ testID: 'composer-dock-fade' });
    const restingFloor = () => renderer!.root.findByProps({ testID: 'composer-dock-floor' });
    // The compact dock anchors a solid floor below the composer with a short soft fade at its bottom edge.
    expect(StyleSheet.flatten(restingBackground().props.style)).toEqual({
      bottom: 0,
      left: 0,
      opacity: 1,
      position: 'absolute',
      right: 0,
    });
    expect(StyleSheet.flatten(restingBackground().props.style)).not.toHaveProperty('top');
    expect(restingFloor().props.className).toBe('bg-chat-background');
    expect(StyleSheet.flatten(restingFloor().props.style)).toEqual({ height: 38 });
    const gradient = restingBackground().findByType('LinearGradient' as never);
    expect(gradient.props).toMatchObject({
      colors: ['rgba(249, 249, 249, 0)', '#f9f9f9', '#f9f9f9'],
      locations: [0, 20 / 21, 1],
      style: { height: 21, marginBottom: -1 },
    });

    mockExpansion.state = { isExpanded: true, isPresented: true };
    progress.set(1);
    act(() => renderer!.update(renderDock()));
    expect(StyleSheet.flatten(restingBackground().props.style)).toMatchObject({ opacity: 0 });
    act(() =>
      layoutNode().props.onLayout({
        nativeEvent: { layout: { height: 600 } },
      }),
    );
    expect(contentInset.get()).toBe(148);
    expect(onHeightChange).toHaveBeenLastCalledWith(600);

    act(() => renderer!.unmount());
    renderer = undefined;
    expect(contentInset.get()).toBe(0);
  });

  it('keeps the solid floor aligned to bottom padding across extraBottomOffset, expansion, and unresolved gradient fallback', () => {
    const progress = cell(0);
    mockExpansion = compactExpansion(progress);

    const renderDock = () => (
      <ComposerDock surface="conversation" extraBottomOffset={64} layoutMode="expandable-overlay">
        <View testID="editor" />
      </ComposerDock>
    );

    act(() => {
      renderer = create(renderDock());
    });

    const restingBackground = () => renderer!.root.findByProps({ testID: 'composer-dock-fade' });
    const restingFloor = () => renderer!.root.findByProps({ testID: 'composer-dock-floor' });

    expect(StyleSheet.flatten(restingFloor().props.style)).toEqual({ height: 102 });
    expect(restingBackground().findAllByType('LinearGradient' as never)).toHaveLength(1);

    mockExpansion.state = { isExpanded: true, isPresented: true };
    progress.set(1);
    act(() => renderer!.update(renderDock()));
    expect(StyleSheet.flatten(restingFloor().props.style)).toEqual({ height: 102 });

    mockExpansion.state = { isExpanded: false, isPresented: false };
    progress.set(0);
    mockResolvedClasses = {};
    act(() => renderer!.update(renderDock()));
    expect(restingBackground().findAllByType('LinearGradient' as never)).toHaveLength(0);
    expect(StyleSheet.flatten(restingBackground().props.style)).not.toHaveProperty('top');
    expect(restingFloor().props.className).toBe('bg-chat-background');
    expect(StyleSheet.flatten(restingFloor().props.style)).toEqual({ height: 102 });
  });

  describe('Android toolbar reservation without a focus provider', () => {
    const compact = { dock: 181, editor: 67 };
    const wide = { dock: 223, editor: 109 };
    let restorePlatform: () => void;
    beforeEach(() => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      restorePlatform = () => platform.restore();
    });
    afterEach(() => restorePlatform());

    function mountEditor() {
      const keyboard = cell(false);
      function Probe() {
        const value = useComposerExpansion();
        useEffect(() => {
          mockExpansion = value;
        }, [value]);
        return null;
      }
      act(() => {
        renderer = create(
          <ComposerExpansion>
            <Probe />
            <ComposerDock layoutMode="expandable-overlay">
              <ComposerEditor
                active={false}
                activeSignal={keyboard}
                expandLabel="Expand"
                field={<View />}
              />
            </ComposerDock>
          </ComposerExpansion>,
        );
      });
      const { contentInset } = mockExpansion!.meta;
      const flush = () => {
        // The child can publish a second update to its parent in the same frame.
        mockReactions.forEach((run) => run());
        mockReactions.forEach((run) => run());
      };
      const layout = (part: 'dock' | 'editor' | 'field', height: number) => {
        const view = renderer!.root.findAllByType(View).find(({ props }) => {
          if (!props.onLayout) return false;
          if (part === 'dock') return props.style?.paddingBottom !== undefined;
          if (part === 'field') return props.style?.[0]?.minHeight !== undefined;
          return props.collapsable === false && props.style?.paddingBottom === undefined;
        });
        act(() => {
          view!.props.onLayout({ nativeEvent: { layout: { height, y: 9 } } });
          flush();
        });
      };
      const setKeyboard = (open: boolean) =>
        act(() => {
          keyboard.set(open);
          flush();
        });
      const finish = () =>
        act(() => {
          mockFinishMorph!();
          flush();
        });
      const reportWide = () => {
        mockNativeHeights = wide;
        layout('dock', 223);
        layout('editor', 109);
      };
      const addAttachment = () => {
        mockNativeHeights = { ...wide, dock: 256 };
        layout('dock', 256);
        expect(contentInset.get()).toBe(256);
      };
      mockNativeHeights = compact;
      layout('dock', 181);
      layout('editor', 67);
      layout('field', 67);
      setKeyboard(true);
      expect(contentInset.get()).toBe(223);
      return {
        contentInset,
        setKeyboard,
        keyboard,
        layout,
        finish,
        reportWide,
        addAttachment,
        flush,
      };
    }

    function closeEditor() {
      const editor = mountEditor();
      editor.reportWide();
      editor.finish();
      editor.setKeyboard(false);
      editor.finish();
      mockNativeHeights = compact;
      return editor;
    }

    it.each([
      'dock first',
      'editor first',
      'coalesced layout',
      'missing dock measurement',
      'already wide',
    ])('reserves the toolbar once when reopening with %s', (order) => {
      const { contentInset, layout, setKeyboard, finish, reportWide, addAttachment } =
        closeEditor();
      if (order === 'already wide') mockNativeHeights = wide;
      if (order === 'dock first') layout('dock', 181);
      if (order === 'editor first' || order === 'missing dock measurement') layout('editor', 67);
      if (order === 'missing dock measurement') mockNativeHeights = { editor: 67 };
      setKeyboard(true);
      expect(contentInset.get()).toBe(223);
      if (order === 'dock first') layout('editor', 67);
      if (order === 'editor first') layout('dock', 181);
      finish();
      expect(contentInset.get()).toBe(223);
      reportWide();
      expect(contentInset.get()).toBe(223);
      addAttachment();
    });

    it.each([false, true])(
      'measures both views before the next frame (early layout %s)',
      (early) => {
        const { keyboard, contentInset, layout, flush, finish, addAttachment } = closeEditor();
        act(() => {
          keyboard.set(true);
          mockReactions.forEach((run) => run());
        });
        // React can commit the toolbar before a deferred parent reaction runs.
        mockNativeHeights = wide;
        if (early) layout('editor', 109);
        act(flush);
        expect(contentInset.get()).toBe(223);
        finish();
        layout('dock', 223);
        if (!early) layout('editor', 109);
        expect(contentInset.get()).toBe(223);
        addAttachment();
      },
    );

    it.each(['opening', 'settled', 'awaiting layout', 'before the first tick'])(
      'keeps the reservation through a reversal while %s',
      (phase) => {
        const { setKeyboard, contentInset, finish, reportWide, addAttachment } = mountEditor();
        if (phase === 'settled') reportWide();
        if (phase !== 'opening') finish();
        if (phase === 'before the first tick') mockMorphStart = 1;
        setKeyboard(false);
        expect(contentInset.get()).toBe(223);
        setKeyboard(true);
        if (phase !== 'before the first tick') finish();
        expect(contentInset.get()).toBe(223);
        reportWide();
        addAttachment();
      },
    );
  });

  it.each([
    { initial: 173, measured: 173, expected: 215 },
    { initial: 173, measured: 223, expected: 223 },
    { initial: 0, measured: 0, expected: 0 },
  ])(
    'holds the editor reservation until the $measured point dock measurement settles',
    ({ initial, measured, expected }) => {
      mockExpansion = compactExpansion();
      const { compactDockHeight, contentInset, editorMorphing, pendingEditorGrowth } =
        mockExpansion.meta;
      compactDockHeight.set(initial);
      act(() => {
        renderer = create(
          <ComposerDock layoutMode="expandable-overlay">
            <View />
          </ComposerDock>,
        );
      });
      const flush = () => mockReactions.forEach((reaction) => reaction());
      expect(contentInset.get()).toBe(initial);
      // The editor takes the two native measurements and publishes the reservation.
      if (initial) contentInset.set(215);
      pendingEditorGrowth.set(42);
      editorMorphing.set(true);
      flush();
      expect(contentInset.get()).toBe(initial ? 215 : 0);
      compactDockHeight.set(measured);
      // Simulate the editor confirming a new dock measurement during the morph.
      if (measured !== initial) pendingEditorGrowth.set(0);
      flush();
      expect(contentInset.get()).toBe(initial ? 215 : 0);
      editorMorphing.set(false);
      flush();
      expect(contentInset.get()).toBe(expected);
      expect(compactDockHeight.get()).toBe(measured);
      compactDockHeight.set(223);
      pendingEditorGrowth.set(0);
      flush();
      expect(contentInset.get()).toBe(223);
      compactDockHeight.set(188);
      flush();
      expect(contentInset.get()).toBe(188);
    },
  );

  it('keeps a delayed reservation across an equal rounded layout until a reflow cancels it', () => {
    mockExpansion = compactExpansion();
    const { contentInset, editorMorphing, pendingEditorGrowth } = mockExpansion.meta;
    act(() => {
      renderer = create(
        <ComposerDock layoutMode="expandable-overlay">
          <View />
        </ComposerDock>,
      );
    });
    const flush = () => mockReactions.forEach((reaction) => reaction());
    const layout = (height: number) => {
      renderer!.root
        .findAllByProps({ pointerEvents: 'box-none' })
        .find((node) => typeof node.props.onLayout === 'function')!
        .props.onLayout({ nativeEvent: { layout: { height } } });
      flush();
    };
    layout(172.2);
    contentInset.set(215);
    pendingEditorGrowth.set(42);
    editorMorphing.set(true);
    flush();
    layout(172.6);
    editorMorphing.set(false);
    flush();
    expect(contentInset.get()).toBe(215);
    expect(pendingEditorGrowth.get()).toBe(42);

    pendingEditorGrowth.set(0);
    flush();
    expect(contentInset.get()).toBe(173);
    layout(222.7);
    expect(contentInset.get()).toBe(223);
  });

  it('releases a reserved toolbar when the keyboard closes before layout', () => {
    mockExpansion = compactExpansion();
    const { compactDockHeight, contentInset, editorMorphing, pendingEditorGrowth } =
      mockExpansion.meta;
    compactDockHeight.set(146);
    act(() => {
      renderer = create(
        <ComposerDock layoutMode="expandable-overlay">
          <View />
        </ComposerDock>,
      );
    });
    contentInset.set(188);
    pendingEditorGrowth.set(42);
    editorMorphing.set(true);
    mockReactions.forEach((reaction) => reaction());
    expect(contentInset.get()).toBe(188);
    pendingEditorGrowth.set(0);
    editorMorphing.set(false);
    mockReactions.forEach((reaction) => reaction());
    expect(contentInset.get()).toBe(146);
  });

  it('keeps list insets steady while the dock moves and the editor morphs', () => {
    const compactDockHeight = cell(0);
    const contentInset = cell(0);
    const dockLift = cell(0);
    const editorMorphing = cell(false);
    const progress = cell(0);
    const isPresentedSignal = cell(false);
    const sheetOffset = cell(0);
    mockExpansion = compactExpansion(progress, {
      compactDockHeight,
      contentInset,
      dockLift,
      editorMorphing,
      isPresentedSignal,
      sheetOffset,
    });
    mockKeyboardMaxHeight = 300;
    mockKeyboardProgress = 0;

    const innerDockStyle = () =>
      StyleSheet.flatten(
        renderer!.root
          .findAllByProps({ pointerEvents: 'box-none' })
          .find((node) =>
            node.children.some((c) => typeof c !== 'string' && c?.props?.testID === 'dock-child'),
          )?.props.style,
      );
    const outerStickyStyle = () =>
      StyleSheet.flatten(
        renderer!.root
          .findAllByProps({ pointerEvents: 'box-none' })
          .find((node) => node.props.accessibilityViewIsModal !== undefined)?.props.style,
      );

    const renderExtraDock = () => (
      <ComposerDock extraBottomOffset={64} keyboardTracking={cell(true)} layoutMode="expandable">
        <View testID="dock-child" />
      </ComposerDock>
    );

    act(() => {
      renderer = create(renderExtraDock());
    });
    const restingPaddingBottom = innerDockStyle().paddingBottom as number;
    expect(restingPaddingBottom).toBeGreaterThanOrEqual(64);
    expect(outerStickyStyle().transform).toEqual([{ translateY: 0 }]);

    const layoutDock = (height: number) =>
      act(() => {
        renderer!.root
          .findAllByProps({ pointerEvents: 'box-none' })
          .find((node) => typeof node.props.onLayout === 'function')
          ?.props.onLayout({ nativeEvent: { layout: { height } } });
        mockReactions.forEach((reaction) => reaction());
      });
    layoutDock(148);
    expect(contentInset.get()).toBe(148);

    mockKeyboardProgress = 1;
    act(() => renderer!.update(renderExtraDock()));
    expect(innerDockStyle().paddingBottom).toBe(restingPaddingBottom);
    expect(outerStickyStyle().transform).toEqual([{ translateY: -300 + 26 + 64 }]);
    expect(dockLift.get()).toBe(210);
    expect(contentInset.get()).toBe(148);

    editorMorphing.set(true);
    for (const height of [150, 165, 190]) {
      layoutDock(height);
      expect(compactDockHeight.get()).toBe(height);
      expect(contentInset.get()).toBe(148);
    }
    editorMorphing.set(false);
    layoutDock(192);
    expect(contentInset.get()).toBe(192);
    // Typing or adding an attachment after the morph grows the list range immediately.
    layoutDock(222);
    expect(contentInset.get()).toBe(222);
    expect(dockLift.get()).toBe(210);

    // Small hardware-keyboard accessory bar clamps collapse so composer never dips below bottom dock.
    mockKeyboardMaxHeight = 55;
    act(() => renderer!.update(renderExtraDock()));
    expect(outerStickyStyle().transform).toEqual([{ translateY: 0 }]);
    expect(dockLift.get()).toBe(0);
    expect(contentInset.get()).toBe(222);

    // Full-screen expansion keeps paddingBottom + compactStickyTranslation invariant so
    // the stationary bottom dock clearance never shifts, while sliding with sheetOffset.
    mockKeyboardMaxHeight = 300;
    mockExpansion.state = { isExpanded: true, isPresented: true };
    isPresentedSignal.set(true);
    sheetOffset.set(240);
    progress.set(0.5);
    act(() => renderer!.update(renderExtraDock()));
    expect(innerDockStyle().paddingBottom).toBe(restingPaddingBottom);
    expect(innerDockStyle().paddingHorizontal).toBe(0);
    expect(dockLift.get()).toBe(210);
    expect(outerStickyStyle().transform).toEqual([{ translateY: -210 + 240 }]);

    sheetOffset.set(0);
    progress.set(1);
    act(() => renderer!.update(renderExtraDock()));
    expect(innerDockStyle().paddingBottom).toBe(restingPaddingBottom);
    expect(innerDockStyle().paddingHorizontal).toBe(0);
    expect(dockLift.get()).toBe(210);
    expect(outerStickyStyle().transform).toEqual([{ translateY: -210 }]);

    // Collapsing back to compact does not re-measure stale expanded frames into contentInset.
    mockExpansion.state = { isExpanded: false, isPresented: false };
    isPresentedSignal.set(false);
    progress.set(0);
    act(() => renderer!.update(renderExtraDock()));
    expect(compactDockHeight.get()).toBe(222);
    expect(contentInset.get()).toBe(222);
  });

  it('keeps floatingAccessory mounted with zero re-renders and zero background/inset pollution across composer expansion', () => {
    const compactDockHeight = cell(0);
    const contentInset = cell(0);
    const progress = cell(0);
    const sheetOffset = cell(0);
    mockExpansion = compactExpansion(progress, {
      compactDockHeight,
      contentInset,
      sheetOffset,
    });
    const onFloatingRender = jest.fn();
    const stableFloatingAccessory = (
      <Profiler id="floating-accessory" onRender={onFloatingRender}>
        <View testID="floating-buttons" />
      </Profiler>
    );
    const renderDock = () => (
      <ComposerDock
        floatingAccessory={stableFloatingAccessory}
        layoutMode="expandable-overlay"
        surface="conversation"
      >
        <View testID="editor" />
      </ComposerDock>
    );

    act(() => {
      renderer = create(renderDock());
    });
    expect(onFloatingRender).toHaveBeenCalledTimes(1);
    onFloatingRender.mockClear();

    const floatingWrap = () =>
      renderer!.root.findByProps({ testID: 'composer-dock-floating-accessory' });
    // Sits outside the composer surface fade/blur background and passes empty-area taps through.
    expect(floatingWrap().props.pointerEvents).toBe('box-none');
    expect(StyleSheet.flatten(floatingWrap().props.style)).toMatchObject({ opacity: 1 });
    expect(floatingWrap().findAllByProps({ testID: 'composer-dock-fade' })).toHaveLength(0);

    // Measuring the inner composer surface never triggers floatingAccessory re-renders.
    const layoutNode = () =>
      renderer!.root
        .findAllByProps({ pointerEvents: 'box-none' })
        .find((node) => typeof node.props.onLayout === 'function')!;
    act(() => {
      layoutNode().props.onLayout({ nativeEvent: { layout: { height: 112 } } });
      mockReactions.forEach((reaction) => reaction());
    });
    expect(compactDockHeight.get()).toBe(112);
    expect(contentInset.get()).toBe(112);
    expect(onFloatingRender).not.toHaveBeenCalled();

    // Expanding fullscreen fades floatingAccessory via restingBackgroundStyle without unmounting or re-rendering it.
    mockExpansion.state = { isExpanded: true, isPresented: true };
    sheetOffset.set(180);
    progress.set(0.5);
    act(() => renderer!.update(renderDock()));
    expect(floatingWrap().props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(floatingWrap().props.style)).toMatchObject({ opacity: 0.5 });

    sheetOffset.set(0);
    progress.set(1);
    act(() => renderer!.update(renderDock()));
    expect(StyleSheet.flatten(floatingWrap().props.style)).toMatchObject({ opacity: 0 });
    expect(
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'floating-buttons',
      ),
    ).toHaveLength(1);
    expect(onFloatingRender).not.toHaveBeenCalled();

    // Collapsing back restores floatingAccessory visibility with zero re-renders.
    mockExpansion.state = { isExpanded: false, isPresented: false };
    progress.set(0);
    act(() => renderer!.update(renderDock()));
    expect(floatingWrap().props.pointerEvents).toBe('box-none');
    expect(StyleSheet.flatten(floatingWrap().props.style)).toMatchObject({ opacity: 1 });
    expect(onFloatingRender).not.toHaveBeenCalled();
  });

  it('isolates ComposerClearance paddingBottom from keyboard dockLift and shrinks centered motion bounds', () => {
    const contentInset = cell(120);
    const dockLift = cell(0);
    const compactDockHeight = cell(120);
    mockExpansion = compactExpansion(cell(0), {
      compactDockHeight,
      contentInset,
      dockLift,
    });
    mockKeyboardProgress = 0;

    const renderClearance = () => (
      <ComposerClearance layout="greeting">
        <View testID="greeting-content" />
      </ComposerClearance>
    );

    act(() => {
      renderer = create(renderClearance());
    });

    const animatedViews = () => renderer!.root.findAllByType(View);
    const outerView = () => animatedViews()[0]!;
    const boundaryView = () => animatedViews()[1]!;
    const innerView = () => animatedViews()[2]!;

    expect(outerView().props.style).toEqual({ paddingBottom: 120 });
    expect(outerView().props.style).not.toHaveProperty('transform');
    expect(boundaryView().props.collapsable).toBe(false);
    expect(boundaryView().props.className).toBe('w-full items-center');
    expect(innerView().props.className).toBe('w-full items-center');
    expect(innerView().props.style).toEqual({ opacity: 1, transform: [{ translateY: 0 }] });

    dockLift.set(200);
    mockKeyboardProgress = 1;
    act(() => renderer!.update(renderClearance()));

    expect(outerView().props.style).toEqual({ paddingBottom: 120 });
    expect(outerView().props.style).not.toHaveProperty('transform');
    expect(innerView().props.style).toEqual({ opacity: 1, transform: [{ translateY: -100 }] });
  });

  it('keeps the expandable collapse backdrop transparent without bg-scrim and collapses on press', () => {
    const collapse = jest.fn();
    mockExpansion = compactExpansion(cell(1));
    mockExpansion.actions.collapse = collapse;
    mockExpansion.state = { isExpanded: true, isPresented: true };

    act(() => {
      renderer = create(
        <ComposerDock collapseLabel="Collapse editor" layoutMode="expandable-overlay">
          <View testID="editor" />
        </ComposerDock>,
      );
    });

    const backdrop = renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.className === 'absolute inset-0',
    );
    expect(backdrop.props.className).not.toContain('bg-scrim');
    expect(backdrop.props.pointerEvents).toBe('auto');

    const collapseButton = backdrop.findByProps({
      accessibilityLabel: 'Collapse editor',
      accessibilityRole: 'button',
    });
    act(() => collapseButton.props.onPress());
    expect(collapse).toHaveBeenCalledTimes(1);
  });

  it('crossfades the popover layer, pins keyboard flight on UI signals, and aligns floatingAccessory to editorMorphShift', () => {
    const progress = cell(0);
    const isPresentedSignal = cell(false);
    const sheetOffset = cell(240);
    const keyboardFlightDelta = cell(-100);
    const editorMorphShift = cell(28);
    mockExpansion = compactExpansion(progress, {
      editorMorphShift,
      isPresentedSignal,
      keyboardFlightDelta,
      sheetOffset,
    });
    mockKeyboardMaxHeight = 300;
    mockKeyboardProgress = 0;

    const renderDock = () => (
      <ComposerDock
        floatingAccessory={<View testID="floating-pill" />}
        layoutMode="expandable-overlay"
      >
        <View testID="dock-child" />
      </ComposerDock>
    );

    act(() => {
      renderer = create(renderDock());
    });

    const floatingWrap = () =>
      renderer!.root.findByProps({ testID: 'composer-dock-floating-accessory' });
    const innerDock = () =>
      renderer!.root
        .findAllByProps({ pointerEvents: 'box-none' })
        .find((node) =>
          node.children.some((c) => typeof c !== 'string' && c?.props?.testID === 'dock-child'),
        )!;
    const outerDock = () =>
      renderer!.root
        .findAllByProps({ pointerEvents: 'box-none' })
        .find((node) => node.props.accessibilityViewIsModal !== undefined)!;
    const popoverBackdrop = () =>
      renderer!.root.find(
        (node) =>
          typeof node.type === 'string' &&
          typeof node.props.className === 'string' &&
          node.props.className.includes('bg-popover'),
      );

    // Compact state tracks Android GPU editorMorphShift on floatingAccessory, ignores sheetOffset,
    // and keeps popover hidden.
    expect(StyleSheet.flatten(floatingWrap().props.style)).toMatchObject({
      opacity: 1,
      transform: [{ translateY: 28 }],
    });
    expect(StyleSheet.flatten(popoverBackdrop().props.style)).toMatchObject({ opacity: 0 });
    expect(StyleSheet.flatten(outerDock().props.style)).toMatchObject({
      transform: [{ translateY: 0 }],
    });

    // At progress = 0 when presented: popover starts transparent rather than popping opaque,
    // and outer stickyStyle tracks sheetOffset via UI-thread isPresentedSignal.
    mockExpansion.state = { isExpanded: true, isPresented: true };
    isPresentedSignal.set(true);
    progress.set(0);
    act(() => renderer!.update(renderDock()));
    expect(StyleSheet.flatten(innerDock().props.style)).toMatchObject({
      paddingHorizontal: 0,
    });
    expect(StyleSheet.flatten(popoverBackdrop().props.style)).toMatchObject({ opacity: 0 });
    expect(StyleSheet.flatten(floatingWrap().props.style)).toMatchObject({
      opacity: 1,
      transform: [{ translateY: 0 }],
    });
    expect(StyleSheet.flatten(outerDock().props.style)).toMatchObject({
      transform: [{ translateY: 240 }],
    });

    // By progress = 0.35 popover has faded fully opaque.
    progress.set(0.35);
    act(() => renderer!.update(renderDock()));
    expect(StyleSheet.flatten(popoverBackdrop().props.style)).toMatchObject({ opacity: 1 });

    // By progress = 1: outer stickyStyle subtracts progress * keyboardFlightDelta
    // (-(-100) = +100) to keep the top edge pinned during mid-flight keyboard motion.
    progress.set(1);
    sheetOffset.set(0);
    act(() => renderer!.update(renderDock()));
    expect(StyleSheet.flatten(outerDock().props.style)).toMatchObject({
      transform: [{ translateY: 100 }],
    });

    // Clearing isPresentedSignal resets sticky offset synchronously even before React updates isPresented.
    sheetOffset.set(240);
    isPresentedSignal.set(false);
    act(() => renderer!.update(renderDock()));
    expect(StyleSheet.flatten(outerDock().props.style)).toMatchObject({
      transform: [{ translateY: 0 }],
    });
  });
});
