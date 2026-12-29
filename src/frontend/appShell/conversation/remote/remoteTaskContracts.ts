import type {
  RemoteTaskCreateInput,
  RemoteTaskDetail,
  RemoteTaskRunView,
  RemoteTaskUpdateInput,
  RemoteTaskView,
} from '@/shared/contracts/remoteAgent';

import type { CatalogCursor, CatalogPage, ConversationSummary } from '../contracts';

/** Task catalog queries and mutations, independent of conversation message actions. */
export interface RemoteTaskCatalogQueries {
  supportsMutations?(): boolean;
  list(
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<CatalogPage<RemoteTaskView>>;
  listSessions(
    taskId: string,
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<CatalogPage<ConversationSummary>>;
  listRuns(
    taskId: string,
    cursor: CatalogCursor | undefined,
    signal: AbortSignal,
  ): Promise<CatalogPage<RemoteTaskRunView>>;
  get?(taskId: string, signal: AbortSignal): Promise<RemoteTaskDetail>;
  pause?(taskId: string): Promise<RemoteTaskDetail>;
  resume?(taskId: string): Promise<RemoteTaskDetail>;
  run?(taskId: string): Promise<void>;
  cancelRun?(taskId: string, runId: string): Promise<void>;
  create?(input: RemoteTaskCreateInput): Promise<void>;
  update?(input: RemoteTaskUpdateInput): Promise<RemoteTaskDetail>;
  delete?(taskId: string, options?: { deleteConversations?: boolean }): Promise<void>;
}
