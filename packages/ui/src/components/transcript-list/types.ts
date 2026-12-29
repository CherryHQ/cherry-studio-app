import type { ComponentType, PropsWithChildren, ReactElement, ReactNode, Ref } from 'react';
import type { ScrollViewProps } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import type { MessageTextMatch } from '../message-row/message-selection';
import type { TranscriptAnchor } from './scroll-anchor';
import type { FollowingReason } from './use-viewport-follow-state';

export type TranscriptItem = Readonly<{ id: string; role: 'user' | 'assistant' | 'system' }>;

/** The host decides which storage namespace belongs to each data window. */
export type TranscriptMemory = {
  read: (dataKey: string) => TranscriptAnchor | undefined;
  write: (dataKey: string, anchor: TranscriptAnchor) => void;
  onScrollError?: (error: unknown, reason: FollowingReason) => void;
};

export type TranscriptListOptions = {
  ref?: Ref<TranscriptListHandle>;
  /** Content belonging to the live end, measured separately from the last answer. */
  assistantFooter?: ReactElement;
  /** The list frame owns row gutters and spacing, including selection layouts. */
  rowInsets?: { horizontal: number; user: number; assistant: number };
  /** Floating content reserved through the keyboard adapter without resizing the viewport. */
  bottomAccessoryHeight?: SharedValue<number>;
  /** Live visual position for floating controls when it differs from the scroll inset. */
  visualBottomAccessoryHeight?: SharedValue<number>;
  contentBottomInset: number;
  contentTopInset: number;
  dataKey?: string;
  enteringMessageId?: string;
  extraData?: unknown;
  initialLayoutReady?: boolean;
  /** Applied once per dataKey, before restoring a saved reading position. */
  initialScrollTarget?: 'end' | { messageId: string; match?: MessageTextMatch };
  /** The loaded window ends before the current conversation's live edge. */
  hasNewerMessages?: boolean;
  /** Omit when the parent resizes the viewport to avoid the keyboard. */
  keyboardOffset?: number;
  /** Signals a programmatic send-time blur whose native keyboard transition may arrive on the next frame. */
  isKeyboardDismissPending?: SharedValue<boolean>;
  /** Use 'always' when an outer press target owns background dismissal. */
  keyboardShouldPersistTaps?: ScrollViewProps['keyboardShouldPersistTaps'];
  onLoadOlder?: () => Promise<void>;
  onLoadNewer?: () => Promise<void>;
  onReturnToLatest?: () => void;
  onReady?: () => void;
  onTargetRestored?: (target: { dataKey: string; messageId: string }) => void;
  /** UI-thread reading progress in [0, 1] updated without React re-renders. */
  scrollProgress?: SharedValue<number>;
  selection?: boolean;
};

export type TranscriptVisibleRow = { id: string; top: number; bottom: number };

export type TranscriptVisibleRowSnapshot = {
  dataKey?: string;
  scrollOffset: number;
  viewportHeight?: number;
  /** Measured rows in the render window, in scroll content coordinates. */
  rows: readonly TranscriptVisibleRow[];
};

/** Controlled direct manipulation without exposing the virtualized-list implementation. */
export type TranscriptListHandle = {
  beginInteraction(): void;
  scrollBy(distance: number): void;
  endInteraction(): void;
  getScrollOffset?(): number;
  getVisibleRowSnapshot?(): TranscriptVisibleRowSnapshot | null;
  scrollToMessage(messageId: string): Promise<boolean>;
};

export type TranscriptListProps<T extends TranscriptItem> = TranscriptListOptions & {
  messages: readonly T[];
  memory?: TranscriptMemory;
  getItemType: (item: T) => string;
  keyExtractor: (item: T) => string;
  itemsAreEqual: (previous: T, next: T) => boolean;
  shouldRestorePosition: (item: T) => boolean;
  renderRow: (item: T, extraData: unknown) => ReactNode;
  contentProvider?: ComponentType<PropsWithChildren>;
  scrollToBottomLabel: string;
  testID?: string;
};
