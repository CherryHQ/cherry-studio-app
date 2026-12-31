import { Portal } from '@ui/components/portal';
import { useNavigationOverlay } from '@ui/components/portal/overlay-navigation';
import { useFoldRegionLayout } from '@ui/layout/fold-region';
import { useEffect } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Dimensions,
  Platform,
  StyleSheet,
  View,
} from 'react-native';

import type {
  FeatureGuideOverlayProps,
  GuideAnchorRect,
  GuideSpotlightPadding,
  GuideSpotlightShape,
  SpotlightCutoutRect,
} from '../feature-guide.types';
import { GuidePopover } from '../guide-popover';
import { SpotlightOverlay } from '../spotlight-overlay';

const SPOTLIGHT_PADDING_PX: Record<GuideSpotlightPadding, number> = {
  none: 0,
  default: 6,
  wide: 8,
};
const ROUNDED_RADIUS = 12;

function toCutoutRect(
  anchor: GuideAnchorRect,
  shape: GuideSpotlightShape,
  paddingPreset: GuideSpotlightPadding,
): SpotlightCutoutRect {
  const padding = SPOTLIGHT_PADDING_PX[paddingPreset];
  const x = anchor.x - padding;
  const y = anchor.y - padding;
  const width = anchor.width + padding * 2;
  const height = anchor.height + padding * 2;

  if (shape === 'circle') {
    const size = Math.max(width, height);
    return {
      borderRadius: size / 2,
      height: size,
      width: size,
      x: x + (width - size) / 2,
      y: y + (height - size) / 2,
    };
  }

  if (shape === 'pill') {
    return { borderRadius: height / 2, height, width, x, y };
  }

  return { borderRadius: ROUNDED_RADIUS + padding, height, width, x, y };
}

/**
 * Controlled overlay combining an optional vector spotlight cutout with an anchored popover.
 * Rendered through CherryUI's root `Portal` so touches inside an unlocked cutout hit the real
 * underlying control without coordinate re-dispatching.
 */
export function FeatureGuideOverlay({
  allowTargetPress = false,
  anchor,
  body,
  isLastStep,
  labels,
  mode,
  onDismiss,
  onPrimaryPress,
  onRemeasure,
  onSkipPress,
  padding = 'default',
  placement = 'auto',
  shape = 'rounded',
  testID = 'feature-guide-overlay',
  title,
  visible,
}: FeatureGuideOverlayProps) {
  const isPresented = visible && anchor !== null;
  const foldLayout = useFoldRegionLayout('window');

  useNavigationOverlay(isPresented, onDismiss, isPresented);

  useEffect(() => {
    if (!isPresented || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onDismiss();
      return true;
    });
    return () => subscription.remove();
  }, [isPresented, onDismiss]);

  useEffect(() => {
    if (!isPresented) return;
    AccessibilityInfo.announceForAccessibility(`${title}. ${body}`);
  }, [body, isPresented, title]);

  useEffect(() => {
    if (!isPresented || !onRemeasure) return;
    const subscription = Dimensions.addEventListener('change', onRemeasure);
    return () => subscription.remove();
  }, [isPresented, onRemeasure]);

  useEffect(() => {
    if (!isPresented || !onRemeasure) return;
    onRemeasure();
  }, [foldLayout, isPresented, onRemeasure]);

  if (!isPresented) return null;

  const cutoutRect = toCutoutRect(anchor, shape, padding);
  const isSpotlight = mode === 'spotlight';

  return (
    <Portal name="feature-guide">
      <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {isSpotlight ? (
          <SpotlightOverlay
            allowTargetPress={allowTargetPress}
            onBackdropPress={onDismiss}
            onTargetPress={onPrimaryPress}
            rect={cutoutRect}
            testID={testID}
          />
        ) : null}
        <GuidePopover
          anchor={cutoutRect}
          body={body}
          isLastStep={isLastStep}
          isModal={isSpotlight}
          labels={labels}
          onPrimaryPress={onPrimaryPress}
          onSkipPress={onSkipPress}
          placement={placement}
          title={title}
          visible={isPresented}
        />
      </View>
    </Portal>
  );
}
