import type { FileEntryId } from '@/shared/data/types/file';

/** A shared attachment after it has been imported into the managed file library. */
export type SystemSharedFile = {
  fileEntryId: FileEntryId;
  mediaType: string;
  name: string;
  size: number;
  uri: string;
};

export type PendingSystemShare = {
  kind: 'share.receive';
  id: string;
};

export type SystemAction = {
  kind: 'share.receive';
  text: string;
  files: readonly SystemSharedFile[];
};

export interface SystemEntryModule {
  subscribePending(listener: () => void): () => void;
  /** True while a claimed share imports its attachments, before it reaches the composer. */
  isReceiving(): boolean;
  subscribeReceiving(listener: () => void): () => void;
  /**
   * Reserves one staged share without importing its attachments yet. Callers settle it via
   * `accept(id)` or `discard(id)`.
   */
  claimNext(): Promise<PendingSystemShare | null>;
  /**
   * Imports the reserved share's attachments into the library and releases its native staging
   * copy before resolving. On failure, native staging is released back so it may be retried.
   */
  accept(id: string): Promise<SystemAction>;
  /**
   * Completes and discards the reserved share's native staging copy without importing attachments.
   */
  discard(id: string): Promise<void>;
}
