import { type ComponentType, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useUniwind } from 'uniwind';

import {
  type ApprovalVisualDecorationProps,
  useVisualThemePack,
  useVisualThemePaused,
} from '../../visual-theme-contract';
import type { VisualAttentionFrameProps } from './visual-attention-frame.types';

function ActiveVisualAttentionDecoration({
  attentionVariant,
  Decoration,
  isSubmitting,
  paused,
  testID,
  topCornerRadius,
}: VisualAttentionFrameProps & {
  Decoration: ComponentType<ApprovalVisualDecorationProps>;
  isSubmitting: boolean;
  paused: boolean;
}) {
  const { theme } = useUniwind();
  const DecorationComponent = Decoration;
  const bleedStyle = useMemo(
    () =>
      attentionVariant === 'collapsed'
        ? styles.collapsedBleed
        : [styles.sheetRimBand, { height: Math.max(88, topCornerRadius + 64) }],
    [attentionVariant, topCornerRadius],
  );

  return (
    <View pointerEvents="none" style={bleedStyle} testID={testID}>
      <DecorationComponent
        attentionVariant={attentionVariant}
        colorScheme={theme === 'dark' ? 'dark' : 'light'}
        isSubmitting={isSubmitting}
        paused={paused}
        reducedMotion={false}
        topCornerRadius={topCornerRadius}
      />
    </View>
  );
}

/**
 * Zero-overhead outer border slot for interaction docks (approval sheets, question docks, collapsed
 * banners). Renders nothing under `'default'` or when Reduce Motion disables material themes.
 */
export function VisualAttentionFrame({
  attentionVariant,
  isSubmitting = false,
  paused = false,
  testID,
  topCornerRadius,
}: VisualAttentionFrameProps) {
  const pack = useVisualThemePack();
  const themePaused = useVisualThemePaused();
  const Decoration = pack?.surfaces.approval;
  if (!Decoration) return null;

  return (
    <ActiveVisualAttentionDecoration
      attentionVariant={attentionVariant}
      Decoration={Decoration}
      isSubmitting={isSubmitting}
      paused={paused || themePaused}
      testID={testID}
      topCornerRadius={topCornerRadius}
    />
  );
}

const styles = StyleSheet.create({
  collapsedBleed: {
    bottom: -10,
    left: -10,
    position: 'absolute',
    right: -10,
    top: -10,
  },
  sheetRimBand: {
    left: -16,
    position: 'absolute',
    right: -16,
    top: -16,
  },
});
