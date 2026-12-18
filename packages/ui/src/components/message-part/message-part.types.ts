import type { LucideIconProps } from '@cherrystudio/app-icons';
import type { ImageSource } from 'expo-image';
import type { ComponentType, ReactNode } from 'react';
import type { PressableProps, ViewProps } from 'react-native';

import type { BottomSheetSizes } from '../bottom-sheet';

export type MessagePartRootProps = ViewProps & {
  children: ReactNode;
};

export type MessagePartStatusProps = {
  accessibilityLabel?: string;
  children: ReactNode;
  expanded?: boolean;
  onPress?: () => void;
  testID?: string;
  /** Optional interactive accessory rendered as a sibling on the trailing edge (never nested inside Pressable). */
  trailingAccessory?: ReactNode;
};

export type MessagePartReasoningProps = {
  children: ReactNode;
  detailTitle?: string;
  state: 'complete' | 'running';
  statusText: string;
  testID?: string;
};

export type MessagePartProcessProps = {
  children: ReactNode;
  /** Initial disclosure state; subsequent renders preserve the reader's choice. */
  defaultExpanded?: boolean;
  expanded?: boolean;
  /** Runs before a reader-initiated inline disclosure toggle. */
  onDisclosureToggle?: () => void;
  onExpandedChange?: (expanded: boolean) => void;
  state: 'complete' | 'running';
  /** A running process can supply a self-updating elapsed-time label. */
  statusText?: ReactNode;
  statusTone?: MessagePartTone;
  title: string;
  testID?: string;
  /** Shown on the trailing edge only while the process row is collapsed. */
  trailingAccessory?: ReactNode;
};

export type MessagePartToolGroupProps = {
  children: ReactNode;
  icon?: ComponentType<LucideIconProps>;
  imageSource?: ImageSource | number;
  /** Optional controlled state retained by the message across process folding. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Runs before a reader-initiated inline disclosure toggle. */
  onDisclosureToggle?: () => void;
  state: 'complete' | 'running';
  /** Static label or self-updating text leaf (e.g. a live elapsed counter). */
  statusText?: ReactNode;
  statusTone?: MessagePartTone;
  testID?: string;
  title: string;
  /** Shown on the trailing edge only while the tool-group row is collapsed. */
  trailingAccessory?: ReactNode;
};

export type MessagePartDetailProps = {
  children: ReactNode;
  /** A title-row action; it stays visible at every sheet height. */
  headerAction?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  sizes?: BottomSheetSizes;
  testID?: string;
  title: string;
  variant?: 'default' | 'source-list';
};

export type MessagePartPendingProps = {
  accessibilityLabel: string;
  /** Why the reply has not started, such as local attachment work. */
  reason?: string;
  testID?: string;
};

export type MessagePartUnknownProps = {
  label: string;
  testID?: string;
};

export type MessagePartSummaryProps = {
  icon?: ComponentType<LucideIconProps>;
  imageSource?: ImageSource | number;
  onPress: () => void;
  state: 'complete' | 'running';
  statusText?: string;
  statusTone?: MessagePartTone;
  testID?: string;
  title: string;
  /** Use static text when adjacent content already shows live progress. */
  titleAnimation?: 'none' | 'shimmer';
  /** Compact trailing accessory (such as tool image thumbnails) rendered beside the summary trigger. */
  trailingAccessory?: ReactNode;
};

export type MessagePartToolProps = Omit<MessagePartSummaryProps, 'imageSource' | 'onPress'> & {
  children: ReactNode;
  detailTitle?: string;
  detailVariant?: 'default' | 'source-list';
};

export type MessagePartErrorProps = {
  /** Read after the label when the block opens a detail surface. */
  accessibilityHint?: string;
  message: string;
  /** Opens a caller-owned detail surface; the block then reads as a button. */
  onPress?: () => void;
  title: string;
};

export type MessagePartPlaceholderProps = {
  description?: string;
  label: string;
  onPress?: () => void;
};

export type MessagePartSourceProps = Omit<PressableProps, 'children' | 'onPress'> & {
  label: string;
  onPress: (url: string) => void;
  url: string;
  variant?: 'card' | 'list-item';
};

export type MessagePartTranslationProps = {
  children: ReactNode;
};

export type MessagePartSectionTitleProps = {
  title: string;
};

export type MessagePartSectionProps = MessagePartSectionTitleProps & {
  action?: ReactNode;
  children: ReactNode;
  tone?: Extract<MessagePartTone, 'danger'>;
};

export type MessagePartTextSectionProps = MessagePartSectionTitleProps & {
  tone?: Extract<MessagePartTone, 'danger'>;
  value: string;
  variant?: 'body' | 'code';
};

export type MessagePartValueSectionProps = MessagePartSectionTitleProps & {
  maxLength?: number;
  value: unknown;
};

export type MessagePartTone = 'danger' | 'default' | 'warning';
