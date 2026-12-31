import type { HistoryPosition } from '@/frontend/appShell/conversation/remote';
import type {
  MessageListHandle,
  MessageListItem,
  MessageListVisibleRowSnapshot,
} from '@/frontend/components/Message';

export type ChatTurn = {
  id: string;
  preview: string;
  scheduledTask?: { name?: string };
  activeNodeId?: string | null;
  position?: HistoryPosition;
};

export type ChatTurnPage = {
  items: readonly ChatTurn[];
  next?: HistoryPosition;
  totalCount?: number;
};

/** The directory is keyed by questions on the displayed branch, not by execution IDs. */
export function getReadingTurnId(
  messages: readonly Pick<MessageListItem, 'id' | 'role'>[],
  snapshot: MessageListVisibleRowSnapshot,
  topInset: number,
  bottomInset: number,
) {
  const height = (snapshot.viewportHeight ?? 0) - topInset - bottomInset;
  if (height <= 0) return;
  const readingLine = snapshot.scrollOffset + topInset + height / 3;
  const row = snapshot.rows.find(({ top, bottom }) => top <= readingLine && readingLine < bottom);
  if (!row) return;

  // A long answer can fill the entire viewport. Its question may be above the render window.
  const index = messages.findIndex((message) => message.id === row.id);
  if (index < 0 || messages[index]?.role === 'system') return;
  for (let i = index; i >= 0; i--) {
    const message = messages[i];
    if (message?.role === 'user') return message.id;
  }
}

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
