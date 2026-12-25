import {
  type ComponentProps,
  type ComponentType,
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  use,
  useCallback,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  ReduceMotion,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { duration, easing } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import { useAfterNextFrame } from '../../utils/use-next-frame';
import { useThemeColor } from '../../utils/use-theme-color';
import { Portal } from '../portal';
import { Surface } from '../surface';
import { TextAnimation, type TextAnimationDirection } from '../text-animation';
import { EffortBackdrop } from './effort-backdrop';
import { EffortGauge } from './effort-gauge';
import {
  type EffortFrame,
  type EffortOverlayLayout,
  getEffortOverlayLayout,
} from './effort-layout';
import { EffortSlider, type EffortSliderOption } from './effort-slider';
import { useEffortClip } from './use-effort-clip';

const openDurationMs = 150;
const openTiming = {
  duration: openDurationMs,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const openMountSettleMs = 34;
const maxCloseDurationMs = duration.fast;
const EFFORT_BACKDROP_FADE_INSET = 96;

type EffortEnvironment = {
  keyboardHeight: number;
  keyboardVisible: boolean;
  selectionKey: string;
  viewportHeight: number;
  viewportWidth: number;
};
type ActiveEffortLayout = EffortOverlayLayout & EffortEnvironment;
type CloseFrame = { opacity: number; progress: number; reveal: number };

function matchesEnvironment(layout: EffortEnvironment, current: EffortEnvironment) {
  return (
    layout.selectionKey === current.selectionKey &&
    layout.viewportHeight === current.viewportHeight &&
    layout.viewportWidth === current.viewportWidth &&
    layout.keyboardVisible === current.keyboardVisible &&
    (!layout.keyboardVisible || Math.abs(layout.keyboardHeight - current.keyboardHeight) <= 1)
  );
}

function getCloseOpacity(progress: number, frame: CloseFrame | null) {
  'worklet';
  if (!frame) return 1;
  if (progress > frame.progress) {
    return interpolate(progress, [frame.progress, 1], [frame.opacity, 1], Extrapolation.CLAMP);
  }
  return frame.progress === 0 ? 0 : (progress / frame.progress) * frame.opacity;
}

export type EffortPickerProps<Value extends string> = {
  children: ReactNode;
  enabled?: boolean;
  onChange: (value: Value) => void;
  options: readonly EffortSliderOption<Value>[];
  /** Identity of the editing context. Changing it cancels an in-flight gesture. */
  selectionScope: string;
  title: string;
  value: Value;
  testID?: string;
  /** Optional route-scoped back handling. The app owns route focus. */
  BackHandler?: ComponentType<{ enabled: boolean; onBack: () => void }>;
};

type PreviewEffort = { selectionKey: string; value: string };

type EffortOverlayHostProps<Value extends string> = Pick<
  EffortPickerProps<Value>,
  'onChange' | 'value' | 'options' | 'BackHandler' | 'title'
> & {
  accessibilityLabel: string;
  gaugeRef: RefObject<ViewInstance | null>;
  hostRef: Ref<{ open: () => void }>;
  rootRef: RefObject<ViewInstance | null>;
  selectionKey: string;
  testID: string;
  setIsOpen: (isOpen: boolean) => void;
  setPreviewEffort: (previewEffort: PreviewEffort | undefined) => void;
  valueIndex: number;
};

const EffortTriggerContext = createContext<ComponentProps<typeof EffortGauge> | null>(null);

function EffortTrigger({ testID }: { testID?: string }) {
  const gauge = use(EffortTriggerContext);
  return gauge ? <EffortGauge {...gauge} testID={testID} /> : null;
}

/** Floats a gauge-anchored effort slider over the still-mounted composer. */
function EffortPickerRoot<Value extends string>({
  BackHandler,
  children,
  enabled = true,
  onChange,
  value,
  options,
  title,
  testID = 'effort-picker',
  selectionScope,
}: EffortPickerProps<Value>) {
  const [isOpen, setIsOpen] = useState(false);
  const [previewEffort, setPreviewEffort] = useState<PreviewEffort>();
  const rootRef = useRef<ViewInstance>(null);
  const gaugeRef = useRef<ViewInstance>(null);
  const hostRef = useRef<{ open: () => void } | null>(null);
  const selectionKey = JSON.stringify([selectionScope, options.map((option) => option.value)]);
  const displayedEffort =
    isOpen && previewEffort?.selectionKey === selectionKey ? previewEffort.value : value;
  const valueIndex = Math.max(
    0,
    options.findIndex((option) => option.value === displayedEffort),
  );
  const accessibilityLabel = `${title}: ${options[valueIndex]?.label ?? ''}`;
  const hasOptions = options.length > 0;
  const canOpen = enabled && hasOptions;
  if (!canOpen) {
    if (isOpen) setIsOpen(false);
    if (previewEffort) setPreviewEffort(undefined);
  }
  const trigger = useMemo(
    () =>
      hasOptions
        ? {
            accessibilityLabel,
            disabled: !enabled,
            onPress: () => hostRef.current?.open(),
            ref: gaugeRef,
          }
        : null,
    [accessibilityLabel, enabled, hasOptions],
  );

  return (
    <>
      <View
        ref={rootRef}
        accessibilityElementsHidden={isOpen}
        collapsable={false}
        importantForAccessibility={isOpen ? 'no-hide-descendants' : 'auto'}
        pointerEvents="box-none"
        testID={`${testID}-morph`}
      >
        <EffortTriggerContext value={trigger}>{children}</EffortTriggerContext>
      </View>

      {canOpen ? (
        <EffortOverlayHost
          accessibilityLabel={accessibilityLabel}
          gaugeRef={gaugeRef}
          hostRef={hostRef}
          onChange={onChange}
          options={options}
          BackHandler={BackHandler}
          testID={testID}
          value={value}
          title={title}
          rootRef={rootRef}
          selectionKey={selectionKey}
          setIsOpen={setIsOpen}
          setPreviewEffort={setPreviewEffort}
          valueIndex={valueIndex}
        />
      ) : null}
    </>
  );
}

function EffortOverlayHost<Value extends string>({
  BackHandler,
  testID,
  accessibilityLabel,
  gaugeRef,
  hostRef,
  onChange,
  options,
  value: selectedValue,
  title,
  rootRef,
  selectionKey,
  setIsOpen,
  setPreviewEffort,
  valueIndex,
}: EffortOverlayHostProps<Value>) {
  const { height: viewportHeight, width: viewportWidth } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => ({
    appearance: state.appearance,
    height: state.height,
    isVisible: state.isVisible,
  }));
  const reducedMotion = useLiveReducedMotion();
  const progress = useSharedValue(0);
  const closeFrame = useSharedValue<CloseFrame | null>(null);
  const closeId = useRef(0);
  const mountedRef = useRef(false);
  const openingRef = useRef(false);
  const closingRef = useRef(false);
  const revealPendingRef = useRef(false);
  const [isClosing, setIsClosing] = useState(false);
  const [layout, setLayout] = useState<ActiveEffortLayout | null>(null);
  const environment = {
    keyboardHeight: keyboard.height,
    keyboardVisible: keyboard.isVisible,
    selectionKey,
    viewportHeight,
    viewportWidth,
  };
  const shouldCloseOnEnvironmentChange =
    layout !== null && !matchesEnvironment(layout, environment);
  const portalName = useId();
  const scrimColor = useThemeColor('constant-black');
  const currentLabel = options[valueIndex]?.label ?? '';
  const [labelIndex, setLabelIndex] = useState(valueIndex);
  const [labelDirection, setLabelDirection] = useState<TextAnimationDirection>('up');
  if (labelIndex !== valueIndex) {
    setLabelIndex(valueIndex);
    setLabelDirection(valueIndex > labelIndex ? 'up' : 'down');
  }

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const finishClose = useCallback(
    (id: number) => {
      if (!mountedRef.current || closeId.current !== id) return;
      setLayout(null);
      setIsOpen(false);
      setIsClosing(false);
    },
    [setIsOpen],
  );

  const close = useCallback(() => {
    if (!layout || closingRef.current) {
      return;
    }

    closingRef.current = true;
    const id = ++closeId.current;
    revealPendingRef.current = false;
    setPreviewEffort(undefined);

    if (reducedMotion) {
      progress.set(0);
      finishClose(id);
      return;
    }

    setIsClosing(true);
    // Use the on-screen progress so interrupted opens reverse from their current frame.
    scheduleOnUI(() => {
      'worklet';
      const start = progress.get();
      const previous = closeFrame.get();
      closeFrame.set({
        opacity: getCloseOpacity(start, previous),
        progress: start,
        reveal: Math.max(start, previous?.reveal ?? 0),
      });
      progress.set(
        withTiming(
          0,
          {
            duration: maxCloseDurationMs * start,
            easing: easing.settle,
            reduceMotion: ReduceMotion.Never,
          },
          (finished) => {
            if (finished) {
              scheduleOnRN(finishClose, id);
            }
          },
        ),
      );
    });
  }, [closeFrame, finishClose, layout, progress, reducedMotion, setPreviewEffort]);

  const present = useCommittedCallback((nextLayout: ActiveEffortLayout, reopening: boolean) => {
    closingRef.current = false;
    setIsClosing(false);
    setLayout(nextLayout);
    setIsOpen(true);

    if (reopening && !reducedMotion) {
      // Keep the exit's opacity and reveal origin until the morph returns to its resting frame.
      progress.set(withTiming(1, openTiming));
    } else {
      closeFrame.set(null);
      progress.set(reducedMotion ? 1 : 0);
      revealPendingRef.current = !reducedMotion;
    }
  });

  const presentMeasured = useCommittedCallback(
    (nextLayout: ActiveEffortLayout | null, reopening: boolean, id: number) => {
      if (nextLayout && matchesEnvironment(nextLayout, environment)) {
        present(nextLayout, reopening);
      } else if (reopening) {
        finishClose(id);
      }
    },
  );

  const open = useCommittedCallback(() => {
    const root = rootRef.current;
    const gauge = gaugeRef.current;
    if ((layout && !closingRef.current) || openingRef.current || !root || !gauge) return;

    const reopening = layout !== null;
    const id = ++closeId.current;
    if (layout && !shouldCloseOnEnvironmentChange) {
      present({ ...layout }, true);
      return;
    }

    openingRef.current = true;
    let rootFrame: EffortFrame | undefined;
    let gaugeFrame: EffortFrame | undefined;
    function openWhenMeasured() {
      if (!rootFrame || !gaugeFrame) return;
      openingRef.current = false;
      if (!mountedRef.current || rootRef.current !== root || gaugeRef.current !== gauge) {
        if (reopening) finishClose(id);
        return;
      }

      const nextLayout = getEffortOverlayLayout(rootFrame, gaugeFrame, {
        height: viewportHeight,
        left: 0,
        top: 0,
        width: viewportWidth,
      });
      presentMeasured(nextLayout ? { ...nextLayout, ...environment } : null, reopening, id);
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

  useAfterNextFrame(shouldCloseOnEnvironmentChange, close);

  // Start after the active overlay host has laid out and its native blur has mounted, so mount
  // work lands before the morph instead of skipping its eased start.
  const reveal = useCallback(() => {
    if (!revealPendingRef.current) {
      return;
    }

    revealPendingRef.current = false;
    progress.set(
      reducedMotion
        ? 1
        : withDelay(openMountSettleMs, withTiming(1, openTiming), ReduceMotion.Never),
    );
  }, [progress, reducedMotion]);

  const updateSelection = useCommittedCallback(
    (source: ActiveEffortLayout | null, value: string, commit: boolean) => {
      if (
        !source ||
        !mountedRef.current ||
        source !== layout ||
        closingRef.current ||
        shouldCloseOnEnvironmentChange
      )
        return;
      setPreviewEffort(commit || value === selectedValue ? undefined : { selectionKey, value });
      if (commit) {
        const chosen = options.find((option) => option.value === value);
        if (chosen) onChange(chosen.value);
      }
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
  const closeOpacity = useDerivedValue(() => getCloseOpacity(progress.get(), closeFrame.get()));
  const contentProgress = useDerivedValue(() =>
    Math.max(progress.get(), closeFrame.get()?.reveal ?? 0),
  );
  const sliderStyle = useEffortClip(progress, closeOpacity, gaugeFrame, sliderFrame);
  const sliderContentStyle = useAnimatedStyle(() => ({
    // Keep the content at its current reveal level and fade it with the parent surface.
    opacity: interpolate(contentProgress.get(), [0.5, 1], [0, 1], Extrapolation.CLAMP),
  }));
  const labelStyle = useAnimatedStyle(() => {
    const reveal = interpolate(contentProgress.get(), [0.58, 1], [0, 1], Extrapolation.CLAMP);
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
        pointerEvents="auto"
        className="absolute top-0 left-0 z-1"
        style={{ height: viewportHeight, width: viewportWidth }}
        testID={keyboardOverlayVisible ? `${testID}-keyboard-backdrop` : `${testID}-backdrop`}
      />

      <Animated.View
        accessibilityElementsHidden={isClosing}
        className="absolute top-0 left-0 z-2 rounded-full"
        importantForAccessibility={isClosing ? 'no-hide-descendants' : 'auto'}
        pointerEvents={isClosing ? 'none' : 'auto'}
        style={[sliderContainerStyle, { shadowColor: scrimColor }, sliderStyle]}
        testID={`${testID}-slider`}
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
                accessibilityLabel={title}
                {...selectionHandlers}
                options={options}
                testID={`${testID}-slider-control`}
                value={selectedValue}
              />
            </Animated.View>
          </View>
        </Surface>
      </Animated.View>

      {isClosing ? (
        <Pressable
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          onPress={open}
          className="absolute z-3"
          style={layout.gaugeFrame}
          testID={`${testID}-reopen`}
        />
      ) : null}

      <Animated.View
        pointerEvents="none"
        className="absolute z-2 items-center justify-center"
        style={[layout.labelFrame, labelStyle]}
      >
        <View testID={`${testID}-label`}>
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
      {BackHandler ? <BackHandler enabled={Boolean(layout)} onBack={close} /> : null}
      {layout && !keyboardOverlayVisible ? (
        <Portal name={`effort-picker-${portalName}`}>
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={close}
            onLayout={reveal}
            pointerEvents="box-none"
            style={StyleSheet.absoluteFill}
          >
            <EffortBackdrop
              testID={testID}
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
          <EffortBackdrop
            testID={testID}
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

const emptyFrame: EffortFrame = { height: 0, left: 0, top: 0, width: 0 };
// Keep the floating shadow outside the clip used by the gauge-to-slider morph.
const sliderContainerStyle = {
  elevation: 8,
  shadowOffset: { height: 8, width: 0 },
  shadowOpacity: 0.16,
  shadowRadius: 20,
} as const;

export const EffortPicker = Object.assign(EffortPickerRoot, { Trigger: EffortTrigger });
