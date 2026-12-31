import type { ReactNode } from 'react';

export type GuideAnchorRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type GuideSpotlightShape = 'rounded' | 'pill' | 'circle';
export type GuideSpotlightPadding = 'none' | 'default' | 'wide';
export type GuidePopoverPlacement = 'auto' | 'above' | 'below';
export type GuideOverlayMode = 'spotlight' | 'popover';

export type GuideTargetMeasure = () => Promise<GuideAnchorRect | null>;

export type GuideTargetProps = {
  children: ReactNode;
  fill?: boolean;
  onRegister: (measure: GuideTargetMeasure) => () => void;
};

export type SpotlightCutoutRect = GuideAnchorRect & {
  borderRadius: number;
};

export type SpotlightOverlayProps = {
  allowTargetPress: boolean;
  onBackdropPress?: () => void;
  onTargetPress?: () => void;
  rect: SpotlightCutoutRect;
  testID?: string;
};

export type GuidePopoverLabels = {
  done: string;
  next: string;
  skip?: string;
  versionBadge?: string;
};

export type FeatureGuideOverlayProps = {
  allowTargetPress?: boolean;
  anchor: GuideAnchorRect | null;
  body: string;
  isLastStep: boolean;
  labels: GuidePopoverLabels;
  mode: GuideOverlayMode;
  onDismiss: () => void;
  onPrimaryPress: () => void;
  onRemeasure?: () => void;
  onSkipPress?: () => void;
  padding?: GuideSpotlightPadding;
  placement?: GuidePopoverPlacement;
  shape?: GuideSpotlightShape;
  testID?: string;
  title: string;
  visible: boolean;
};
