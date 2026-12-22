import Maximize2Icon from '@cherrystudio/app-icons/icons/maximize-2';
import Minimize2Icon from '@cherrystudio/app-icons/icons/minimize-2';
import {
  createContext,
  type PropsWithChildren,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import { type LayoutChangeEvent, Platform, Pressable, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { duration, easing } from '../../../motion';
import type { ComposerInputProps } from '../composer.types';
import { type ComposerFieldFocusRect, ComposerFocusContext } from '../hooks/use-composer-context';
import {
  compactPlaceholderBoxStyle,
  compactTextInputBoxStyle,
  composerActionSize,
  COMPOSER_MAX_TEXT_HEIGHT,
  surfacePaddingBottom,
  surfacePaddingHorizontal,
  surfacePaddingTop,
} from '../utils/composer-layout';
import { composerExpansionAccessorySlot, useComposerExpansion } from './composer-expansion';

const restingInputHeight = composerActionSize;
const fieldContentStyle = { minHeight: restingInputHeight };
const restingActionSlotWidth = composerExpansionAccessorySlot;
const activeToolbarGap = 10;
const fieldActionInsetStyle = { paddingRight: restingActionSlotWidth };
const expandedAccessoriesRowStyle = {
  minHeight: composerExpansionAccessorySlot,
  paddingRight: composerExpansionAccessorySlot,
} as const;
const expandedFooterMaskStyle = { height: 1200, top: -activeToolbarGap } as const;
// Shorter than the keyboard on purpose: the editor finishes its shape early in the keyboard's
// travel, so the transcript reads one motion with a small early growth instead of two
// overlapping ones. Interruptions reverse it; Reduce Motion lands directly.
const activeTransitionMotion = {
  duration: duration.micro,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;

function computeEditorFieldFocusRect(
  topY: number,
  height: number,
  isActive: boolean,
  hasCompactAccessory: boolean,
  restingTrailingActionCount: number,
): ComposerFieldFocusRect {
  const topInset = topY <= surfacePaddingTop ? topY : 0;
  const bottomInset = isActive ? 0 : surfacePaddingBottom;
  return {
    height: height + topInset + bottomInset,
    left:
      surfacePaddingHorizontal +
      (isActive ? 0 : restingActionSlotWidth * (hasCompactAccessory ? 2 : 1)),
    right:
      surfacePaddingHorizontal +
      (isActive ? 0 : restingActionSlotWidth * restingTrailingActionCount),
    top: topY - topInset,
  };
}

type EditorContextValue = {
  state: { active: boolean; isExpanded: boolean; canExpand: boolean };
  meta: { progress: SharedValue<number> };
};

const EditorContext = createContext<EditorContextValue | null>(null);

function ComposerExpansionSpacer({ extraHeight }: { extraHeight: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({
    height: extraHeight.get(),
  }));
  return <Animated.View pointerEvents="none" style={style} testID="composer-expansion-spacer" />;
}

/**
 * The compact-to-editing layout shared by input contexts. The caller supplies
 * its native field and composes the toolbar as children.
 * The same field stays mounted through editing and manual expansion.
 */
export function ComposerEditor({
  active,
  activeSignal,
  children,
  compactAccessory,
  expandLabel,
  field,
  restingTrailingActionCount = 1,
  testID,
}: PropsWithChildren<{
  active: boolean;
  /**
   * UI-thread source of the same state as `active`. When supplied, it drives both
   * directions while React uses `active` for controls and accessibility.
   */
  activeSignal?: SharedValue<boolean>;
  /** One action-sized preview beside the resting field; its presence never activates editing. */
  compactAccessory?: ReactNode;
  expandLabel: string;
  field: ReactNode;
  /** Action-sized slots kept visible at the end of the resting toolbar. */
  restingTrailingActionCount?: number;
  testID?: string;
}>) {
  const expansion = useComposerExpansion();
  const composerFocus = use(ComposerFocusContext);
  const focusOwnerRef = useRef({});
  const isPresented = expansion?.state.isPresented ?? false;
  const isInputActive = active || isPresented;
  const lastMeasuredHeight = useRef(restingInputHeight);
  const editorTopRef = useRef(surfacePaddingTop);
  const editorHeightRef = useRef(restingInputHeight);
  const naturalFieldHeight = useSharedValue(restingInputHeight);
  const activation = activeSignal ?? active;
  const editingTarget = useDerivedValue(
    () => isPresented || (typeof activation === 'boolean' ? activation : activation.get()),
  );
  const activeProgress = useDerivedValue<number>(() =>
    withTiming(editingTarget.get() ? 1 : 0, activeTransitionMotion),
  );
  const editorMorphing = expansion?.meta.editorMorphing;
  useAnimatedReaction(
    () => activeProgress.get() !== (editingTarget.get() ? 1 : 0),
    (morphing) => editorMorphing?.set(morphing),
  );
  const expansionHeight = expansion?.meta.extraHeight;
  const collapseEditor = expansion?.actions.collapse;
  const canExpand = expansion !== null;
  const hasCompactAccessory = compactAccessory != null;
  const context = useMemo(
    () => ({
      state: { active: isInputActive, isExpanded: isPresented, canExpand },
      meta: { progress: activeProgress },
    }),
    [activeProgress, canExpand, isInputActive, isPresented],
  );

  useEffect(() => () => collapseEditor?.(), [collapseEditor]);
  useEffect(() => () => editorMorphing?.set(false), [editorMorphing]);

  const publishFieldFocusRect = useCallback(() => {
    if (!composerFocus) return;
    const fieldHeight = isPresented
      ? Math.max(
          restingInputHeight,
          editorHeightRef.current - (restingInputHeight + activeToolbarGap),
        )
      : lastMeasuredHeight.current;
    composerFocus.setFieldFocusRect(
      focusOwnerRef.current,
      computeEditorFieldFocusRect(
        editorTopRef.current,
        fieldHeight,
        isInputActive,
        hasCompactAccessory,
        restingTrailingActionCount,
      ),
    );
  }, [composerFocus, hasCompactAccessory, isInputActive, isPresented, restingTrailingActionCount]);

  useLayoutEffect(() => {
    publishFieldFocusRect();
  }, [publishFieldFocusRect]);

  useEffect(
    () => () => {
      composerFocus?.clearFieldFocusRect(focusOwnerRef.current);
    },
    [composerFocus],
  );

  const handleEditorLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { height, y } = event.nativeEvent.layout;
      if (typeof y === 'number' && Number.isFinite(y)) editorTopRef.current = y;
      if (typeof height === 'number' && Number.isFinite(height) && height > 0) {
        editorHeightRef.current = height;
      }
      publishFieldFocusRect();
    },
    [publishFieldFocusRect],
  );

  const isAndroid = Platform.OS === 'android';
  const morphFrameStyle = useAnimatedStyle(() => ({
    height:
      naturalFieldHeight.get() +
      (isAndroid ? (editingTarget.get() ? 1 : 0) : activeProgress.get()) *
        (restingInputHeight + activeToolbarGap),
  }));
  const fieldFrameStyle = useAnimatedStyle(() =>
    isPresented
      ? {
          bottom: restingInputHeight + activeToolbarGap,
          height: undefined,
          left: 0,
          right: 0,
        }
      : {
          // Pin height to the measured draft instead of animating `bottom`, avoiding per-frame
          // Fabric Yoga commits during keyboard open/close while keeping target width snapped.
          bottom: undefined,
          height: naturalFieldHeight.get(),
          left: editingTarget.get() ? 0 : restingActionSlotWidth * (hasCompactAccessory ? 2 : 1),
          right: editingTarget.get() ? 0 : restingActionSlotWidth * restingTrailingActionCount,
        },
  );
  const compactAccessoryStyle = useAnimatedStyle(() => ({ opacity: 1 - activeProgress.get() }));
  const accessoryLift = expansion?.meta.accessoryLift;
  const sheetOffset = expansion?.meta.sheetOffset;
  const fieldLiftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: accessoryLift?.get() ?? 0 }],
  }));
  const toolbarRowStyle = useAnimatedStyle(() => {
    const offset = -(sheetOffset?.get() ?? 0);
    return {
      transform: [{ translateY: offset === 0 ? 0 : offset }],
    };
  });
  const handleFieldLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measuredHeight = event.nativeEvent.layout.height;
      if (!Number.isFinite(measuredHeight)) return;
      // Preserve Yoga's pixel-grid-aligned height instead of rounding up to whole dp:
      // on non-integer-density Android displays, shifting a bottom-anchored composer by
      // an off-grid integer dp shifts Yoga's absolute-top rounding phase and can oscillate
      // between adjacent physical pixel heights across an integer dp boundary.
      const nextHeight = Math.max(
        restingInputHeight,
        Math.min(COMPOSER_MAX_TEXT_HEIGHT, measuredHeight),
      );
      const previousHeight = lastMeasuredHeight.current;
      if (previousHeight === nextHeight) return;
      lastMeasuredHeight.current = nextHeight;
      naturalFieldHeight.set(nextHeight);
      publishFieldFocusRect();
    },
    [naturalFieldHeight, publishFieldFocusRect],
  );

  return (
    <EditorContext value={context}>
      <View
        collapsable={false}
        className={isPresented ? 'relative' : 'relative overflow-hidden'}
        onLayout={composerFocus ? handleEditorLayout : undefined}
        pointerEvents="box-none"
      >
        <Animated.View pointerEvents="none" style={morphFrameStyle} />
        <Animated.View
          collapsable={false}
          className={isPresented ? 'absolute top-0' : 'absolute top-0 overflow-hidden'}
          pointerEvents="box-none"
          style={fieldFrameStyle}
        >
          <Animated.View
            className={
              isPresented ? 'absolute inset-0' : 'absolute top-0 right-0 left-0 justify-center'
            }
            onLayout={isPresented ? undefined : handleFieldLayout}
            pointerEvents="box-none"
            style={[fieldContentStyle, fieldLiftStyle]}
          >
            {field}
          </Animated.View>
        </Animated.View>
        {isPresented && expansionHeight ? (
          <ComposerExpansionSpacer extraHeight={expansionHeight} />
        ) : null}
        {hasCompactAccessory ? (
          <Animated.View
            accessibilityElementsHidden={isInputActive}
            className="absolute bottom-0 size-8"
            importantForAccessibility={isInputActive ? 'no-hide-descendants' : 'auto'}
            pointerEvents={isInputActive ? 'none' : 'auto'}
            style={[{ left: restingActionSlotWidth }, compactAccessoryStyle]}
          >
            {compactAccessory}
          </Animated.View>
        ) : null}
        {expansion && isInputActive && !isPresented ? (
          <Pressable
            accessibilityLabel={expandLabel}
            accessibilityRole="button"
            accessibilityState={{ expanded: false }}
            className="absolute top-0 right-0 size-8 items-center justify-center"
            hitSlop={6}
            onPress={expansion.actions.expand}
            testID={testID}
          >
            <Maximize2Icon className="size-4 text-muted-foreground" />
          </Pressable>
        ) : null}
        <Animated.View
          className="absolute right-0 bottom-0 left-0 flex-row items-center gap-2"
          pointerEvents="box-none"
          style={isPresented ? toolbarRowStyle : undefined}
        >
          {isPresented ? (
            <View
              className="absolute -right-4 -left-4 bg-popover"
              pointerEvents="none"
              style={expandedFooterMaskStyle}
            />
          ) : null}
          {children}
        </Animated.View>
      </View>
    </EditorContext>
  );
}

/** Optional field layout for adapters that add app-specific paste or rich-text behavior. */
export function useComposerEditorInput(
  hasText: boolean,
): Pick<ComposerInputProps, 'layout' | 'style'> | null {
  const context = use(EditorContext);
  if (!context) return null;
  const { active, isExpanded, canExpand } = context.state;
  if (!active) {
    return {
      layout: 'content',
      style: hasText ? compactTextInputBoxStyle : compactPlaceholderBoxStyle,
    };
  }
  return {
    layout: isExpanded ? 'fill' : 'content',
    style: !isExpanded && canExpand ? fieldActionInsetStyle : undefined,
  };
}

/** Preserves the leading toolbar slot structure inside `Composer.Editor`. */
export function ComposerEditorLeading({
  children,
  reserveSpace,
}: PropsWithChildren<{ reserveSpace?: boolean }>) {
  return (
    <View className="shrink-0" pointerEvents="box-none">
      {children ?? (reserveSpace ? <View className="w-8 shrink-0" /> : null)}
    </View>
  );
}

/** Reveal secondary tools without fading ancestors of native glass controls. */
export function ComposerEditorSecondary({ children }: PropsWithChildren) {
  const context = use(EditorContext);
  if (!context) throw new Error('Composer.EditorSecondary requires Composer.Editor');
  const { active } = context.state;
  const { progress } = context.meta;
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateY: (1 - progress.get()) * restingInputHeight },
      { scale: interpolate(progress.get(), [0, 1], [0.92, 1], Extrapolation.CLAMP) },
    ],
  }));
  return (
    <Animated.View
      accessibilityElementsHidden={!active}
      className="min-w-0 shrink"
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      pointerEvents={active ? 'auto' : 'none'}
      style={style}
    >
      {children}
    </Animated.View>
  );
}

/** Attachments and the large editor's collapse action share the top row. */
export function ComposerEditorAccessories({
  children,
  collapseLabel,
  testID,
}: PropsWithChildren<{ collapseLabel: string; testID?: string }>) {
  const expansion = useComposerExpansion();
  const isExpanded = expansion?.state.isExpanded ?? false;
  const isPresented = expansion?.state.isPresented ?? false;
  const isPresentedRef = useRef(isPresented);
  const progress = expansion?.meta.progress;
  const hasAccessoriesRow = expansion?.meta.hasAccessoriesRow;
  const accessoriesCompactHeight = expansion?.meta.accessoriesCompactHeight;
  const accessoriesLiveHeight = expansion?.meta.accessoriesLiveHeight;

  useLayoutEffect(() => {
    isPresentedRef.current = isPresented;
    if (!isPresented && accessoriesCompactHeight && accessoriesLiveHeight) {
      accessoriesCompactHeight.set(accessoriesLiveHeight.get());
    }
  }, [accessoriesCompactHeight, accessoriesLiveHeight, isPresented]);

  useLayoutEffect(() => {
    if (!hasAccessoriesRow) return;
    hasAccessoriesRow.set(true);
    return () => {
      hasAccessoriesRow.set(false);
      accessoriesCompactHeight?.set(0);
      accessoriesLiveHeight?.set(0);
    };
  }, [accessoriesCompactHeight, accessoriesLiveHeight, hasAccessoriesRow]);

  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measuredHeight = Math.ceil(event.nativeEvent.layout.height);
      accessoriesLiveHeight?.set(measuredHeight);
      if (!isPresentedRef.current) {
        accessoriesCompactHeight?.set(measuredHeight);
      }
    },
    [accessoriesCompactHeight, accessoriesLiveHeight],
  );

  const actionStyle = useAnimatedStyle(() => ({ opacity: progress?.get() ?? 0 }));
  return (
    <View className="relative" style={isPresented ? expandedAccessoriesRowStyle : undefined}>
      <View onLayout={expansion ? handleContentLayout : undefined}>{children}</View>
      {expansion ? (
        <Animated.View
          accessibilityElementsHidden={!isExpanded}
          className="absolute top-0 right-0 size-8"
          importantForAccessibility={isExpanded ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isExpanded ? 'auto' : 'none'}
          style={actionStyle}
        >
          <Pressable
            accessibilityLabel={collapseLabel}
            accessibilityRole="button"
            accessibilityState={{ expanded: isExpanded }}
            className="flex-1 items-center justify-center"
            hitSlop={6}
            onPress={expansion.actions.collapse}
            testID={testID}
          >
            <Minimize2Icon className="size-5 text-muted-foreground" />
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}
