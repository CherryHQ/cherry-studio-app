import type { RemoteAttachment, RemotePage } from './views';

export type RemoteFollowupPersistence = 'durable' | 'memory';
export type RemoteFollowupState = 'queued' | 'editing' | 'sending';

export type RemoteFollowupSummary = {
  revision: string;
  count: number;
  paused: boolean;
  persistence: RemoteFollowupPersistence;
  canPause: boolean;
  canSteer: boolean;
};

export type RemoteFollowupAttachment = {
  attachmentId: string;
  filename: string;
  mediaType: string;
  byteLength?: string;
  sha256?: string;
};

export type RemoteFollowupItem = {
  followupId: string;
  revision: string;
  text: string;
  attachments: readonly RemoteFollowupAttachment[];
  state: RemoteFollowupState;
};

export type RemoteFollowupListPage = RemotePage<RemoteFollowupItem> & {
  queueRevision: string;
  paused: boolean;
  persistence: RemoteFollowupPersistence;
  canPause: boolean;
  canSteer: boolean;
};

export type RemoteFollowupEnqueueInput = {
  sessionId: string;
  text: string;
  attachments?: RemoteAttachment[];
  mode?: 'queue' | 'steer';
  expectedExecutionId?: string;
};

export type RemoteFollowupEditInput = {
  sessionId: string;
  followupId: string;
  expectedRevision: string;
  text: string;
  retainAttachmentIds?: readonly string[];
};
