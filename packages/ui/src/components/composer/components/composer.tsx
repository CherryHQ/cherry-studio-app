import { type ComponentType, useMemo } from 'react';
import { I18nManager, StyleSheet, View } from 'react-native';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from 'react-native-reanimated';
import { useUniwind } from 'uniwind';

import {
  type ComposerVisualDecorationProps,
  useVisualThemePack,
  useVisualThemePaused,
} from '../../../visual-theme-contract';
import { SurfaceFrame } from '../../surface/surface-frame/surface-frame';
import type { ComposerLabels, ComposerProps } from '../composer.types';
import {
  ComposerActionsContext,
  type ComposerActionsContextValue,
  ComposerStateContext,
  type ComposerStateContextValue,
  ComposerValueContext,
} from '../hooks/use-composer-context';
import { surfaceRadius, surfaceStyle } from '../utils/composer-layout';
import { ComposerAction } from './composer-action';
import { ComposerCollapsible } from './composer-collapsible';
import {
  ComposerDock,
  useComposerDecorationsPaused,
  useComposerInlineLeadingOffset,
} from './composer-dock';
import {
  ComposerEditor,
  ComposerEditorAccessories,
  ComposerEditorLeading,
  ComposerEditorSecondary,
} from './composer-editor';
import {
  ComposerExpansion,
  ComposerExpansionBackground,
  ComposerExpansionMeasure,
  useComposerExpansion,
} from './composer-expansion';
import { ComposerInput } from './composer-input';
import { ComposerPill } from './composer-pill';
import { ComposerSend } from './composer-send';
import { ComposerToolbar } from './composer-toolbar';
import { MorphMenu } from './morph-menu';

const defaultLabels: ComposerLabels = {
  send: 'Send message',
  stop: 'Stop generating',
};

function ActiveComposerDecoration({
  activeSignal,
  Decoration,
  paused,
  streaming,
}: {
  activeSignal?: SharedValue<boolean>;
  Decoration: ComponentType<ComposerVisualDecorationProps>;
  paused: boolean;
  streaming: boolean;
}) {
  const { theme } = useUniwind();
  const expansion = useComposerExpansion();
  const activeProgress = useDerivedValue<number>(() =>
    withTiming(activeSignal?.get() ? 1 : 0, { duration: 320 }),
  );
  const expansionFadeStyle = useAnimatedStyle(() => {
    const progress = expansion?.meta.progress.get() ?? 0;
    return { opacity: Math.max(0, 1 - progress) };
  });
  const DecorationComponent = Decoration;

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.decorationBleed, expansionFadeStyle]}
      testID="composer-visual-decoration"
    >
      <DecorationComponent
        activeProgress={activeProgress}
        colorScheme={theme === 'dark' ? 'dark' : 'light'}
        cornerRadius={surfaceRadius}
        paused={paused}
        reducedMotion={false}
        streaming={streaming}
      />
    </Animated.View>
  );
}

function ComposerVisualDecorationSlot({
  activeSignal,
  decorationPaused,
  isExpansionPresented,
  streaming,
}: {
  activeSignal?: SharedValue<boolean>;
  decorationPaused: boolean;
  isExpansionPresented: boolean;
  streaming: boolean;
}) {
  const pack = useVisualThemePack();
  const dockPaused = useComposerDecorationsPaused();
  const themePaused = useVisualThemePaused();
  const Decoration = pack?.surfaces.composer;
  if (!Decoration) return null;
  return (
    <ActiveComposerDecoration
      activeSignal={activeSignal}
      Decoration={Decoration}
      paused={decorationPaused || dockPaused || isExpansionPresented || themePaused}
      streaming={streaming}
    />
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
  activeSignal,
  autoFocus = false,
  canSend,
  children,
  decorationPaused = false,
  labels,
  onChangeText,
  onSend,
  onStop,
  placeholder,
  streaming = false,
  style,
  testID,
  value,
}: ComposerProps) {
  const expansion = useComposerExpansion();
  const isExpansionPresented = expansion?.state.isPresented ?? false;
  const resolvedCanSend = canSend ?? value.trim().length > 0;
  const state = useMemo<ComposerStateContextValue>(
    () => ({
      canSend: resolvedCanSend,
      labels: labels ? { ...defaultLabels, ...labels } : defaultLabels,
      streaming,
    }),
    [labels, resolvedCanSend, streaming],
  );

  // Split from the state on purpose: this half only changes when the caller's
  // handlers do, so a tool that merely acts — opens a menu, toggles a setting —
  // keeps its identity while the user types. Nothing derived from `value` may
  // leak in here, or the split buys nothing.
  const actions = useMemo<ComposerActionsContextValue>(
    () => ({
      changeText: onChangeText,
      send: onSend,
      stop: onStop,
    }),
    [onChangeText, onSend, onStop],
  );

  const inlineLeadingOffset = useComposerInlineLeadingOffset();
  const surfaceFrameStyle = useAnimatedStyle(() => {
    const offset = inlineLeadingOffset?.get() ?? 0;
    return I18nManager.isRTL ? { left: 0, right: offset } : { left: offset, right: 0 };
  });

  return (
    <View pointerEvents="box-none" style={style} testID={testID}>
      <Animated.View
        className={isExpansionPresented ? undefined : 'ios:shadow-field android:shadow-sm'}
        pointerEvents="auto"
        style={[
          styles.surfaceBackground,
          !isExpansionPresented && styles.surfaceShadowShape,
          surfaceFrameStyle,
        ]}
      >
        <ComposerVisualDecorationSlot
          activeSignal={activeSignal}
          decorationPaused={decorationPaused}
          isExpansionPresented={isExpansionPresented}
          streaming={streaming}
        />
        <SurfaceFrame
          className={isExpansionPresented ? 'bg-popover' : 'border border-border bg-card'}
          cornerRadius={surfaceRadius}
          style={styles.surfaceFill}
        >
          <ComposerExpansionBackground />
        </SurfaceFrame>
      </Animated.View>
      <View pointerEvents="box-none" style={surfaceStyle}>
        <ComposerValueContext value={value}>
          <ComposerStateContext value={state}>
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
          </ComposerStateContext>
        </ComposerValueContext>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  decorationBleed: {
    bottom: -18,
    left: -18,
    position: 'absolute',
    right: -18,
    top: -18,
  },
  surfaceBackground: {
    bottom: 0,
    position: 'absolute',
    top: 0,
  },
  surfaceFill: {
    borderCurve: 'continuous',
    flex: 1,
  },
  surfaceShadowShape: {
    borderCurve: 'continuous',
    borderRadius: surfaceRadius,
  },
});

ComposerRoot.displayName = 'Composer';

export const Composer = Object.assign(ComposerRoot, {
  Action: ComposerAction,
  Collapsible: ComposerCollapsible,
  Dock: ComposerDock,
  Editor: ComposerEditor,
  EditorAccessories: ComposerEditorAccessories,
  EditorLeading: ComposerEditorLeading,
  EditorSecondary: ComposerEditorSecondary,
  Expansion: ComposerExpansion,
  ExpansionMeasure: ComposerExpansionMeasure,
  Input: ComposerInput,
  Menu: MorphMenu,
  Pill: ComposerPill,
  Send: ComposerSend,
  Toolbar: ComposerToolbar,
});
