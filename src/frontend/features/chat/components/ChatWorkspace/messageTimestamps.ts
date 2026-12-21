import type { MessageListItem } from '@/frontend/components/Message';
const MESSAGE_TIME_INTERVAL_MS = 5 * 60 * 1000;

export function getTimestampMessageIds(messages: readonly MessageListItem[]): ReadonlySet<string> {
  const ids = new Set<string>();
  let previousTimestamp: number | undefined;

  for (const message of messages) {
    if (message.role === 'system' || !message.createdAt) continue;

    const timestamp = new Date(message.createdAt).getTime();
    if (Number.isNaN(timestamp)) continue;

    if (
      previousTimestamp === undefined ||
      timestamp - previousTimestamp >= MESSAGE_TIME_INTERVAL_MS
    ) {
      ids.add(message.id);
    }
    previousTimestamp = timestamp;
  }

  return ids;
}

export function formatMessageCreatedAt(createdAt: string | undefined): string | undefined {
  if (!createdAt) {
    return undefined;
  }

  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');

  return `${month}/${day} ${hour}:${minute}`;
}
