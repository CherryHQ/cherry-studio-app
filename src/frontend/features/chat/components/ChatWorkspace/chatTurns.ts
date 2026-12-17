import type { HistoryPosition } from '@/frontend/appShell/conversation/remote';
import type { MessageListHandle } from '@/frontend/components/Message';

export type ChatTurn = {
  id: string;
  preview: string;
  scheduledTask?: { taskId: string; name?: string };
  activeNodeId?: string | null;
  position?: HistoryPosition;
};

export type ChatTurnPage = {
  items: readonly ChatTurn[];
  next?: HistoryPosition;
  totalCount?: number;
};

export type ChatTurnNavigator = {
  scope: string;
  queryKey: readonly unknown[];
  /** Prefer newest-relative numbering while a desktop history's total is unknown. */
  numbersFromLatest?: boolean;
  read(position: HistoryPosition | undefined, signal: AbortSignal): Promise<ChatTurnPage>;
  jump(
    turn: ChatTurn,
    scrollToMessage: MessageListHandle['scrollToMessage'],
  ): void | Promise<'restored' | 'unavailable' | 'retryable' | 'cancelled'>;
};
