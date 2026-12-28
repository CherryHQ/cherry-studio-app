import type { NotificationItem, NotificationSource } from '@/shared/data/api/schemas/notifications';

export type NotificationFeedSourceSession = {
  /** Resolves once any connect-time synchronization (such as localized notes) finishes. */
  whenReady?(): Promise<void>;
  /** Refresh this source. `force: true` marks an explicit user-initiated refresh. */
  refresh(options: { force: boolean; signal: AbortSignal }): Promise<void>;
  /** Release subscriptions and abort any source-owned background work. */
  dispose(): void;
};

export type NotificationFeedSourceContext = {
  readonly platform: 'ios' | 'android';
  readonly language: string;
  /** Read currently persisted items for this source (empty if disconnected). */
  read(): readonly NotificationItem[];
  /** Replace persisted items for this source while preserving local read receipts. */
  write(items: NotificationItem[]): void;
};

export type NotificationFeedSource = {
  readonly source: NotificationSource;
  /** Device-scoped persistence key for this platform. */
  storageKey(platform: 'ios' | 'android'): string;
  /** Connect to the inbox for the active platform and UI language. */
  connect(context: NotificationFeedSourceContext): NotificationFeedSourceSession;
};
