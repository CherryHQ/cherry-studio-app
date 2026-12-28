export type NotificationSyncState = Readonly<{
  /** Opaque cache partition. All old reads and actions expire on an identity change. */
  scope: string;
  refreshing: boolean;
  failed: boolean;
}>;

export type NotificationRefreshOptions = Readonly<{
  forceAppUpdate?: boolean;
}>;

export interface NotificationsModule {
  getState(): NotificationSyncState;
  subscribe(listener: () => void): () => void;
  connect(language: string): () => void;
  refresh(options?: NotificationRefreshOptions): Promise<void>;
}
