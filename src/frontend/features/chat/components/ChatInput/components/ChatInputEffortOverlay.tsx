import {
  Portal,
  Surface,
  TextAnimation,
  type TextAnimationDirection,
} from '@cherrystudio/ui/components';
import { duration, easing } from '@cherrystudio/ui/motion';
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  use,
  useCallback,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { OverKeyboardView, useKeyboardState } from 'react-native-keyboard-controller';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import type { ChatInputReasoningEffort } from '@/frontend/components/Composer/utils/chatInputReasoning';
import { getChatInputReasoningEffortOption } from '@/frontend/components/Composer/utils/chatInputReasoning';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useAfterNextFrame } from '@/frontend/hooks/useNextFrame';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { EffortSlider } from '../effortSlider';
import {
  type ChatInputEffortFrame,
  type ChatInputEffortOverlayLayout,
  getChatInputEffortOverlayLayout,
} from '../utils/chatInputEffortLayout';
import { ChatInputEffortBackdrop } from './ChatInputEffortBackdrop/ChatInputEffortBackdrop';
import { ChatInputEffortGauge } from './ChatInputEffortGauge';

const openDurationMs = 150;
const openMountSettleMs = 34;
const maxCloseDurationMs = duration.fast;
const EFFORT_BACKDROP_FADE_INSET = 96;

type ActiveEffortLayout = ChatInputEffortOverlayLayout & {
  keyboardHeight: number;
  keyboardVisible: boolean;
  selectionKey: string;
  viewportHeight: number;
  viewportWidth: number;
};

type ChatInputEffortOverlayProps = {
  children: ReactNode;
  onChange: (value: ChatInputReasoningEffort) => void;
  reasoningEffort: ChatInputReasoningEffort;
  reasoningEfforts: readonly ChatInputReasoningEffort[];
  selectionScope: string;
};

type PreviewEffort = { selectionKey: string; value: string };

type EffortOverlayHostProps = Pick<ChatInputEffortOverlayProps, 'onChange' | 'reasoningEffort'> & {
  gaugeRef: RefObject<ViewInstance | null>;
  hostRef: Ref<{ open: () => void }>;
  options: ComponentProps<typeof EffortSlider>['options'];
  reasoningLabel: string;
  rootRef: RefObject<ViewInstance | null>;
  selectionKey: string;
  setIsOpen: (isOpen: boolean) => void;
  setPreviewEffort: (previewEffort: PreviewEffort | undefined) => void;
  valueIndex: number;
};

const ChatInputEffortTriggerContext = createContext<ComponentProps<
  typeof ChatInputEffortGauge
> | null>(null);

export function ChatInputEffortTrigger() {
  const gauge = use(ChatInputEffortTriggerContext);
  return gauge ? <ChatInputEffortGauge {...gauge} /> : null;
}

/** Floats a gauge-anchored effort slider over the still-mounted composer. */
export function ChatInputEffortOverlay({
  children,
  onChange,
  reasoningEffort,
  reasoningEfforts,
  selectionScope,
}: ChatInputEffortOverlayProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [previewEffort, setPreviewEffort] = useState<PreviewEffort>();
  const rootRef = useRef<ViewInstance>(null);
  const gaugeRef = useRef<ViewInstance>(null);
  const hostRef = useRef<{ open: () => void } | null>(null);
  const selectionKey = JSON.stringify([selectionScope, reasoningEfforts]);
  const options = useMemo(
    () =>
      reasoningEfforts.map((value) => ({
        label: t(getChatInputReasoningEffortOption(value)?.labelKey ?? value),
        value,
      })),
    [reasoningEfforts, t],
  );
  const displayedEffort =
    isOpen && previewEffort?.selectionKey === selectionKey ? previewEffort.value : reasoningEffort;
  const valueIndex = Math.max(
    0,
    options.findIndex((option) => option.value === displayedEffort),
  );
  const reasoningLabel = t('chat.reasoning.title');
  const accessibilityLabel = `${reasoningLabel}: ${options[valueIndex]?.label ?? ''}`;
  const hasOptions = options.length > 0;
  const trigger = useMemo(
    () =>
      hasOptions
        ? { accessibilityLabel, onPress: () => hostRef.current?.open(), ref: gaugeRef }
        : null,
    [accessibilityLabel, hasOptions],
  );

  return (
    <>
      <View
        ref={rootRef}
        accessibilityElementsHidden={isOpen}
        collapsable={false}
        importantForAccessibility={isOpen ? 'no-hide-descendants' : 'auto'}
        pointerEvents="box-none"
        testID="chat-input-effort-morph"
      >
        <ChatInputEffortTriggerContext value={trigger}>{children}</ChatInputEffortTriggerContext>
      </View>

      <EffortOverlayHost
        gaugeRef={gaugeRef}
        hostRef={hostRef}
        onChange={onChange}
        options={options}
        reasoningEffort={reasoningEffort}
        reasoningLabel={reasoningLabel}
        rootRef={rootRef}
        selectionKey={selectionKey}
        setIsOpen={setIsOpen}
        setPreviewEffort={setPreviewEffort}
        valueIndex={valueIndex}
      />
    </>
  );
}

function EffortOverlayHost({
  gaugeRef,
  hostRef,
  onChange,
  options,
  reasoningEffort,
  reasoningLabel,
  rootRef,
  selectionKey,
  setIsOpen,
  setPreviewEffort,
  valueIndex,
}: EffortOverlayHostProps) {
  const { height: viewportHeight, width: viewportWidth } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => ({
    appearance: state.appearance,
    height: state.height,
    isVisible: state.isVisible,
  }));
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);
  const closeStartProgress = useSharedValue<number | null>(null);
  const openingRef = useRef(false);
  const closingRef = useRef(false);
  const revealPendingRef = useRef(false);
  const [layout, setLayout] = useState<ActiveEffortLayout | null>(null);
  const portalName = useId();
  const scrimColor = useThemeColor('constant-black');
  const currentLabel = options[valueIndex]?.label ?? '';
  const [labelIndex, setLabelIndex] = useState(valueIndex);
  const [labelDirection, setLabelDirection] = useState<TextAnimationDirection>('up');
  if (labelIndex !== valueIndex) {
    setLabelIndex(valueIndex);
    setLabelDirection(valueIndex > labelIndex ? 'up' : 'down');
  }

  const finishClose = useCallback(() => {
    setLayout(null);
    setIsOpen(false);
  }, [setIsOpen]);

  const close = useCallback(() => {
    if (!layout || closingRef.current) {
      return;
    }

    closingRef.current = true;
    revealPendingRef.current = false;
    setPreviewEffort(undefined);

    if (reducedMotion) {
      progress.set(0);
      finishClose();
      return;
    }

    // Use the on-screen progress so interrupted opens reverse from their current frame.
    scheduleOnUI(() => {
      'worklet';
      const start = progress.get();
      closeStartProgress.set(start);
      progress.set(
        withTiming(
          0,
          { duration: maxCloseDurationMs * start, easing: easing.settle },
          (finished) => {
            if (finished) {
              scheduleOnRN(finishClose);
            }
          },
        ),
      );
    });
  }, [closeStartProgress, finishClose, layout, progress, reducedMotion, setPreviewEffort]);

  const open = useCommittedCallback(() => {
    const root = rootRef.current;
    const gauge = gaugeRef.current;
    if (layout || openingRef.current || !root || !gauge) return;

    openingRef.current = true;
    let rootFrame: ChatInputEffortFrame | undefined;
    let gaugeFrame: ChatInputEffortFrame | undefined;
    function openWhenMeasured() {
      if (!rootFrame || !gaugeFrame) return;
      openingRef.current = false;
      if (rootRef.current !== root || gaugeRef.current !== gauge) return;

      const nextLayout = getChatInputEffortOverlayLayout(rootFrame, gaugeFrame, {
        height: viewportHeight,
        left: 0,
        top: 0,
        width: viewportWidth,
      });
      if (!nextLayout) return;

      closingRef.current = false;
      closeStartProgress.set(null);
      progress.set(reducedMotion ? 1 : 0);
      revealPendingRef.current = !reducedMotion;
      setLayout({
        ...nextLayout,
        keyboardHeight: keyboard.height,
        keyboardVisible: keyboard.isVisible,
        selectionKey,
        viewportHeight,
        viewportWidth,
      });
      setIsOpen(true);
    }
    root.measureInWindow((left, top, width, height) => {
      rootFrame = { height, left, top, width };
      openWhenMeasured();
    });
    gauge.measureInWindow((left, top, width, height) => {
      gaugeFrame = { height, left, top, width };
      openWhenMeasured();
    });
  });
  useImperativeHandle(hostRef, () => ({ open }), [open]);

  const shouldCloseOnEnvironmentChange = Boolean(
    layout &&
    (layout.selectionKey !== selectionKey ||
      layout.viewportHeight !== viewportHeight ||
      layout.viewportWidth !== viewportWidth ||
      layout.keyboardVisible !== keyboard.isVisible ||
      (layout.keyboardVisible && Math.abs(layout.keyboardHeight - keyboard.height) > 1)),
  );
  useAfterNextFrame(shouldCloseOnEnvironmentChange, close);
  useFocusedBackPress(close, Boolean(layout));

  // Start after the active overlay host has laid out and its native blur has mounted, so mount
  // work lands before the morph instead of skipping its eased start.
  const reveal = useCallback(() => {
    if (!revealPendingRef.current) {
      return;
    }

    revealPendingRef.current = false;
    progress.set(
      withDelay(
        openMountSettleMs,
        withTiming(1, { duration: openDurationMs, easing: easing.settle }),
      ),
    );
  }, [progress]);

  const updateSelection = useCommittedCallback(
    (source: ActiveEffortLayout | null, value: string, commit: boolean) => {
      if (
        !source ||
        !rootRef.current ||
        source !== layout ||
        closingRef.current ||
        shouldCloseOnEnvironmentChange
      )
        return;
      setPreviewEffort(commit || value === reasoningEffort ? undefined : { selectionKey, value });
      if (commit) onChange(value as ChatInputReasoningEffort);
    },
  );
  const selectionHandlers = useMemo(
    () => ({
      onChange: (value: string) => updateSelection(layout, value, true),
      onPreviewChange: (value: string) => updateSelection(layout, value, false),
    }),
    [layout, updateSelection],
  );
  const gaugeFrame = layout?.gaugeFrame ?? emptyFrame;
  const sliderFrame = layout?.sliderFrame ?? emptyFrame;
  // Fade over the remaining trip to the gauge. The backdrop uses the same clock, and
  // the animation completion removes the tap catcher when the exit finishes.
  const closeOpacity = useDerivedValue(() => {
    const start = closeStartProgress.get();
    if (start === null) return 1;
    return start === 0 ? 0 : progress.get() / start;
  });
  const sliderStyle = useAnimatedStyle(() => ({
    height: interpolate(
      progress.value,
      [0, 1],
      [gaugeFrame.height, sliderFrame.height],
      Extrapolation.CLAMP,
    ),
    left: interpolate(
      progress.value,
      [0, 1],
      [gaugeFrame.left, sliderFrame.left],
      Extrapolation.CLAMP,
    ),
    opacity: closeOpacity.get(),
    top: interpolate(
      progress.value,
      [0, 1],
      [gaugeFrame.top, sliderFrame.top],
      Extrapolation.CLAMP,
    ),
    width: interpolate(
      progress.value,
      [0, 1],
      [gaugeFrame.width, sliderFrame.width],
      Extrapolation.CLAMP,
    ),
  }));
  const sliderContentStyle = useAnimatedStyle(() => ({
    // Keep the content at its current reveal level and fade it with the parent surface.
    opacity: interpolate(
      closeStartProgress.get() ?? progress.get(),
      [0.5, 1],
      [0, 1],
      Extrapolation.CLAMP,
    ),
  }));
  const labelStyle = useAnimatedStyle(() => {
    const reveal = interpolate(
      closeStartProgress.get() ?? progress.get(),
      [0.58, 1],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const opacity = reveal * closeOpacity.get();

    return { opacity, transform: [{ translateY: 5 * (1 - opacity) }] };
  });
  const keyboardOverlayVisible = Boolean(layout?.keyboardVisible && layout.keyboardHeight > 0);
  const focusFrame = layout
    ? {
        height:
          layout.sliderFrame.top +
          layout.sliderFrame.height -
          layout.labelFrame.top +
          EFFORT_BACKDROP_FADE_INSET * 2,
        top: layout.labelFrame.top - EFFORT_BACKDROP_FADE_INSET,
      }
    : null;
  const overlayControls = layout ? (
    <>
      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onPress={close}
        style={{
          height: viewportHeight,
          left: 0,
          position: 'absolute',
          top: 0,
          width: viewportWidth,
          zIndex: 1,
        }}
        testID={
          keyboardOverlayVisible
            ? 'chat-input-effort-keyboard-backdrop'
            : 'chat-input-effort-backdrop'
        }
      />

      <Animated.View
        className="rounded-full"
        style={[sliderContainerStyle, { shadowColor: scrimColor }, sliderStyle]}
        testID="chat-input-effort-slider"
      >
        <Surface
          className="absolute inset-0 bg-popover"
          shape="pill"
          style={StyleSheet.absoluteFill}
          tone="popover"
        >
          <View className="absolute inset-0 items-center justify-center overflow-hidden rounded-full">
            {/* Fixed at the resting size so the morph clips the track instead of re-laying it out every frame. */}
            <Animated.View
              className="justify-center"
              style={[
                { height: layout.sliderFrame.height, width: layout.sliderFrame.width },
                sliderContentStyle,
              ]}
            >
              <EffortSlider
                accessibilityLabel={reasoningLabel}
                {...selectionHandlers}
                options={options}
                testID="chat-input-effort-slider-control"
                value={reasoningEffort}
              />
            </Animated.View>
          </View>
        </Surface>
      </Animated.View>

      <Animated.View
        pointerEvents="none"
        style={[labelContainerStyle, layout.labelFrame, labelStyle]}
      >
        <View testID="chat-input-effort-label">
          {/* Reserve the widest effort label so a centered label never re-centers mid-rotation. */}
          <View
            accessibilityElementsHidden
            className="h-0"
            importantForAccessibility="no-hide-descendants"
          >
            {options.map((option) => (
              <Text
                key={option.value}
                className="font-semibold text-base opacity-0"
                numberOfLines={1}
              >
                {option.label}
              </Text>
            ))}
          </View>
          {/* Unclipped so the rotation's cross-fade stays visible instead of a hard mask. */}
          <TextAnimation.Rotating
            className="overflow-visible"
            direction={labelDirection}
            numberOfLines={1}
            text={currentLabel}
            textClassName="text-center font-semibold text-base text-foreground"
          />
        </View>
      </Animated.View>
    </>
  ) : null;

  return (
    <>
      {layout && !keyboardOverlayVisible ? (
        <Portal name={`chat-input-effort-${portalName}`}>
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={close}
            onLayout={reveal}
            pointerEvents="box-none"
            style={StyleSheet.absoluteFill}
          >
            <ChatInputEffortBackdrop
              focusFrame={focusFrame}
              progress={progress}
              scrimColor={scrimColor}
              variant="app"
            />
            {overlayControls}
          </View>
        </Portal>
      ) : null}

      <OverKeyboardView visible={keyboardOverlayVisible}>
        {/* Reparenting into the keyboard window requires a gesture root in that window. */}
        <GestureHandlerRootView
          accessibilityViewIsModal
          collapsable={false}
          onAccessibilityEscape={close}
          onLayout={reveal}
          pointerEvents="box-none"
          style={{ height: viewportHeight, position: 'absolute', width: viewportWidth }}
        >
          {/* One full-window backdrop lets the blur sample across the app/keyboard boundary. */}
          <ChatInputEffortBackdrop
            focusFrame={focusFrame}
            progress={progress}
            scrimColor={scrimColor}
            tint={keyboard.appearance}
            variant="keyboard"
          />
          {overlayControls}
        </GestureHandlerRootView>
      </OverKeyboardView>
    </>
  );
}

const emptyFrame: ChatInputEffortFrame = { height: 0, left: 0, top: 0, width: 0 };
// Keep the floating shadow outside the clip used by the gauge-to-slider morph.
const sliderContainerStyle = {
  elevation: 8,
  position: 'absolute',
  shadowOffset: { height: 8, width: 0 },
  shadowOpacity: 0.16,
  shadowRadius: 20,
  zIndex: 2,
} as const;
const labelContainerStyle = {
  alignItems: 'center',
  justifyContent: 'center',
  position: 'absolute',
  zIndex: 2,
} as const;
