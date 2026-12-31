import { type RefObject, use, useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { I18nManager, type LayoutChangeEvent, Platform, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';

import {
  ConversationReadingContext,
  readingInset,
  readingSurfaceScaleY,
} from '../../../../layout/reading-dock';
import { BackgroundPressArea } from '../../../background-press';
import { SurfaceFrame } from '../../../surface/surface-frame';
import type { ComposerInputHandle, ComposerLabels, ComposerProps } from '../../composer.types';
import {
  ComposerActionsContext,
  type ComposerActionsContextValue,
  type ComposerFieldFocusRect,
  ComposerFocusContext,
  type ComposerFocusContextValue,
  ComposerInputContext,
  ComposerMorphContext,
  type ComposerMorphContextValue,
  ComposerSeparateStopContext,
} from '../../hooks/use-composer-context';
import { surfaceRadius, surfaceStyle } from '../../utils/composer-layout';
import {
  ComposerEditingBanner,
  ComposerNote,
  ComposerActionDot,
  ComposerIconStack,
  ComposerClear,
  ComposerEditorTrailing,
} from '../composer-accessories';
import { ComposerAction } from '../composer-action';
import { ComposerCollapsible } from '../composer-collapsible';
import { ComposerClearance, ComposerDock, ComposerSheetBackdrop } from '../composer-dock';
import {
  ComposerEditor,
  ComposerEditorAccessories,
  ComposerEditorLeading,
  ComposerEditorSecondary,
} from '../composer-editor';
import {
  ComposerExpansion,
  ComposerExpansionBackground,
  ComposerExpansionMeasure,
  ComposerHeaderAccessory,
  useComposerExpansion,
} from '../composer-expansion';
import { ComposerInput } from '../composer-input';
import { ComposerPill, ComposerPillGroup } from '../composer-pill';
import { ComposerSend } from '../composer-send';
import { ComposerToolbar } from '../composer-toolbar';
import { MorphMenu } from '../morph-menu';

const defaultLabels: ComposerLabels = {
  send: 'Send message',
  stop: 'Stop generating',
};

const COMPOSER_SHADOW_CLASS_NAME =
  'shadow-sm shadow-constant-black/8 dark:shadow-constant-black/35';

const HIDDEN_FIELD_FOCUS_STYLE = {
  height: 0,
  left: 0,
  right: 0,
  top: 0,
} as const;

function sameFieldFocusRect(
  left: ComposerFieldFocusRect | null,
  right: ComposerFieldFocusRect | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.top === right.top &&
    left.left === right.left &&
    left.right === right.right &&
    left.height === right.height
  );
}

class ComposerFocusStore {
  private inputRegistration: {
    input: RefObject<ComposerInputHandle | null>;
    isFocused: RefObject<boolean>;
  } | null = null;
  private rect: ComposerFieldFocusRect | null = null;
  private rectOwner: object | null = null;
  private readonly rectListeners = new Set<() => void>();

  readonly context: ComposerFocusContextValue = {
    clearFieldFocusRect: (owner) => {
      if (this.rectOwner !== owner) return;
      this.rectOwner = null;
      this.setRect(null);
    },
    focusInput: () => {
      const current = this.inputRegistration;
      if (!current || current.isFocused.current) return;
      current.input.current?.focus();
    },
    registerInput: (input, isFocused) => {
      const registration = { input, isFocused };
      this.inputRegistration = registration;
      return () => {
        if (this.inputRegistration === registration) {
          this.inputRegistration = null;
        }
      };
    },
    setFieldFocusRect: (owner, rect) => {
      this.rectOwner = owner;
      this.setRect(rect);
    },
  };

  getRect = () => this.rect;

  subscribeRect = (listener: () => void) => {
    this.rectListeners.add(listener);
    return () => {
      this.rectListeners.delete(listener);
    };
  };

  private setRect(next: ComposerFieldFocusRect | null) {
    if (sameFieldFocusRect(this.rect, next)) return;
    this.rect = next;
    for (const listener of this.rectListeners) listener();
  }
}

/** Leaf subscriber so discrete field-geometry updates never re-render the Composer root. */
function ComposerFieldFocusOverlay({
  store,
  testID,
}: {
  store: ComposerFocusStore;
  testID?: string;
}) {
  const rect = useSyncExternalStore(store.subscribeRect, store.getRect, store.getRect);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="box-none"
      style={[styles.fieldFocusOverlay, rect ?? HIDDEN_FIELD_FOCUS_STYLE]}
    >
      <BackgroundPressArea
        fill
        onPress={store.context.focusInput}
        testID={testID ? `${testID}-field-focus-area` : undefined}
      />
    </View>
  );
}

/**
 * A composer surface: a text field that grows with its content and, under it, a
 * toolbar row. Nothing but the field is built in — tools are injected as
 * children, so the same component backs a chat screen, an image prompt, or
 * whatever comes next.
 *
 * Controlled — `value` and its callbacks are the caller's to own. The field
 * underneath is a rich text input and owns its own buffer, so `value` is
 * Markdown rather than the glyphs on screen, and it is pushed down only when it
 * differs from what the field last reported. Pass `children` to arrange the
 * parts yourself; the default is the standard layout with a lone send button.
 */
function ComposerRoot({
  autoFocus = false,
  canSend,
  children,
  labels,
  onChangeText,
  onSend,
  onStop,
  placeholder,
  stopPlacement = 'primary',
  streaming = false,
  style,
  testID,
  value,
}: ComposerProps) {
  const expansion = useComposerExpansion();
  const isExpansionPresented = expansion?.state.isPresented ?? false;
  const isExpansionPresentedSignal = expansion?.meta.isPresentedSignal;
  const readingProgress = use(ConversationReadingContext)?.progress;
  const surfaceSize = useSharedValue({ width: 0, height: 0 });
  const direction = I18nManager.isRTL ? -1 : 1;
  const measureSurface = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      surfaceSize.set({ width, height });
    },
    [surfaceSize],
  );
  // Transform only the backing glass and its shadow. Text, icons and native hit areas
  // retain their natural size, and the trailing edge stays fixed throughout the morph.
  const readingTransform = useDerivedValue(() => {
    const p = readingProgress?.get() ?? 0;
    if (!p) return [];
    const { width, height } = surfaceSize.get();
    if (!width || !height) return [];
    const inset = readingInset(p);
    return [
      { translateX: (direction * inset) / 2 },
      { scaleX: 1 - inset / width },
      { scaleY: readingSurfaceScaleY(p, height) },
    ];
  });
  const readingSurfaceStyle = useAnimatedStyle(() => ({ transform: readingTransform.get() }));
  const resolvedCanSend = canSend ?? value.trim().length > 0;
  const stop = streaming ? onStop : undefined;
  const hasSeparateStop = !!stop && stopPlacement === 'beside-send';
  const input = useMemo(() => ({ value, onChangeText }), [value, onChangeText]);
  const actions = useMemo<ComposerActionsContextValue>(
    () => ({
      canSend: resolvedCanSend,
      labels: labels ? { ...defaultLabels, ...labels } : defaultLabels,
      send: onSend,
      stop,
    }),
    [labels, onSend, resolvedCanSend, stop],
  );

  const isAndroid = Platform.OS === 'android';
  const [focusStore] = useState(() => new ComposerFocusStore());
  const [isMorphHeld, setIsMorphHeld] = useState(false);
  const isMorphHeldSignal = useSharedValue(false);
  const morphShift = useSharedValue(0);
  const morphContext = useMemo<ComposerMorphContextValue | null>(
    () =>
      isAndroid
        ? { isMorphHeld, isMorphHeldSignal, morphShift, setMorphHeld: setIsMorphHeld }
        : null,
    [isAndroid, isMorphHeld, isMorphHeldSignal, morphShift],
  );
  const isAndroidMorphActive = isAndroid && isMorphHeld && !isExpansionPresented;
  const androidMorphShiftStyle = useAnimatedStyle(() => {
    const active =
      isAndroid && isMorphHeldSignal.get() && !(isExpansionPresentedSignal?.get() ?? false);
    const shift = active ? morphShift.get() : 0;
    return {
      transform: [{ translateY: shift === 0 ? 0 : shift }],
    };
  });
  const androidShadowStyle = useAnimatedStyle(() => {
    if (!isAndroid || (isExpansionPresentedSignal?.get() ?? false)) {
      return { opacity: 0 };
    }
    const shift = isMorphHeldSignal.get() ? morphShift.get() : 0;
    return {
      transform: readingTransform.get(),
      opacity: shift <= 0 ? 1 : Math.max(0, 1 - shift / 12),
    };
  });
  const surfaceLayer = (
    <>
      <SurfaceFrame
        className="border border-transparent bg-card dark:border-border-subtle"
        cornerRadius={surfaceRadius}
        style={styles.surfaceFill}
      />
      <ComposerExpansionBackground />
    </>
  );
  const composerContent = (
    <ComposerMorphContext value={morphContext}>
      <ComposerFocusContext value={focusStore.context}>
        <ComposerInputContext value={input}>
          <ComposerSeparateStopContext value={hasSeparateStop}>
            <ComposerActionsContext value={actions}>
              {children ?? (
                <>
                  <ComposerInput
                    autoFocus={autoFocus}
                    placeholder={placeholder}
                    testID={testID ? `${testID}-input` : undefined}
                  />
                  <ComposerToolbar>
                    <ComposerSend testID={testID ? `${testID}-send` : undefined} />
                  </ComposerToolbar>
                </>
              )}
            </ComposerActionsContext>
          </ComposerSeparateStopContext>
        </ComposerInputContext>
      </ComposerFocusContext>
    </ComposerMorphContext>
  );

  return (
    <View
      onLayout={readingProgress ? measureSurface : undefined}
      pointerEvents="box-none"
      style={style}
      testID={testID}
    >
      {isAndroid ? (
        <>
          {!isExpansionPresented ? (
            <Animated.View
              className={COMPOSER_SHADOW_CLASS_NAME}
              collapsable={false}
              pointerEvents="none"
              style={[styles.surfaceBackground, styles.surfaceShape, androidShadowStyle]}
            />
          ) : null}
          <Animated.View
            collapsable={false}
            pointerEvents="auto"
            style={[
              styles.surfaceBackground,
              readingSurfaceStyle,
              !isExpansionPresented && styles.surfaceShape,
              isAndroidMorphActive && styles.surfaceMorphClip,
            ]}
          >
            <Animated.View style={[styles.surfaceFill, androidMorphShiftStyle]}>
              {surfaceLayer}
            </Animated.View>
          </Animated.View>
        </>
      ) : (
        <Animated.View
          className={isExpansionPresented ? undefined : COMPOSER_SHADOW_CLASS_NAME}
          pointerEvents="auto"
          style={[
            styles.surfaceBackground,
            !isExpansionPresented && styles.surfaceShape,
            readingSurfaceStyle,
          ]}
        >
          {surfaceLayer}
        </Animated.View>
      )}
      <ComposerFieldFocusOverlay store={focusStore} testID={testID} />
      {isAndroid ? (
        <Animated.View pointerEvents="box-none" style={[surfaceStyle, androidMorphShiftStyle]}>
          {composerContent}
        </Animated.View>
      ) : (
        <View pointerEvents="box-none" style={surfaceStyle}>
          {composerContent}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fieldFocusOverlay: {
    position: 'absolute',
  },
  surfaceBackground: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  surfaceFill: {
    borderCurve: 'continuous',
    flex: 1,
  },
  surfaceMorphClip: {
    overflow: 'hidden',
  },
  surfaceShape: {
    borderCurve: 'continuous',
    borderRadius: surfaceRadius,
  },
});

ComposerRoot.displayName = 'Composer';

export const Composer = Object.assign(ComposerRoot, {
  Action: ComposerAction,
  EditingBanner: ComposerEditingBanner,
  Note: ComposerNote,
  ActionDot: ComposerActionDot,
  IconStack: ComposerIconStack,
  Clear: ComposerClear,
  EditorTrailing: ComposerEditorTrailing,
  Collapsible: ComposerCollapsible,
  Dock: ComposerDock,
  Clearance: ComposerClearance,
  SheetBackdrop: ComposerSheetBackdrop,
  Editor: ComposerEditor,
  EditorAccessories: ComposerEditorAccessories,
  EditorLeading: ComposerEditorLeading,
  EditorSecondary: ComposerEditorSecondary,
  Expansion: ComposerExpansion,
  ExpansionMeasure: ComposerExpansionMeasure,
  HeaderAccessory: ComposerHeaderAccessory,
  Input: ComposerInput,
  Menu: MorphMenu,
  Pill: ComposerPill,
  PillGroup: ComposerPillGroup,
  Send: ComposerSend,
  Toolbar: ComposerToolbar,
});
