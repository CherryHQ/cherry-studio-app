import type { RemotePage } from './views';

export type RemoteAttentionKind = 'interaction' | 'execution';
export type RemoteCatalogDomain = 'agents' | 'sessions' | 'attention';

export type RemoteAttentionSummary = {
  pendingInteractionCount: number;
  activeExecutionCount: number;
};

export type RemoteAttentionInteractionSummary = {
  id: string;
  revision: string;
  executionId: string;
  toolCallId: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  summary: string;
  kind?: 'decision' | 'question';
  toolName?: string;
  hasForm?: boolean;
  inputDigest: string;
  expiresAt?: string;
};

export type RemoteAttentionItem =
  | {
      kind: 'interaction';
      sessionId: string;
      agentId: string;
      sessionTitle: string;
      updatedAt: string;
      requestedAt: string;
      interaction: RemoteAttentionInteractionSummary;
    }
  | {
      kind: 'execution';
      sessionId: string;
      agentId: string;
      sessionTitle: string;
      updatedAt: string;
      executionId: string;
      status: 'running' | 'awaiting-approval' | 'finalizing';
      pendingInteractionCount?: number;
    };

export type RemoteAttentionPage = RemotePage<RemoteAttentionItem> & {
  catalogEpoch: string;
  catalogRevision: string;
  attentionRevision: string;
  summary?: RemoteAttentionSummary;
};

export type RemoteCatalogSyncResult = {
  catalogEpoch: string;
  catalogRevision: string;
  attentionRevision: string;
  changed: boolean;
  domains: readonly RemoteCatalogDomain[];
  pendingInteractionCount: number;
  activeExecutionCount: number;
  changedSessionIds?: readonly string[];
  truncated?: boolean;
};
