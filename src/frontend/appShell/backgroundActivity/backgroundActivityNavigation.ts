import type { Href } from 'expo-router';

import { chatHref, remoteChatHref } from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { parseBackgroundTaskUrl } from '@/shared/backgroundActivity/taskLink';

/** Maps a task link to the route that owns it; anything else opens nothing. */
export function backgroundActivityHref(url: unknown, scheme: string): Href | undefined {
  const link = parseBackgroundTaskUrl(url, scheme);
  switch (link?.kind) {
    case 'remote-chat':
      return remoteChatHref({ connectionId: link.connectionId, sessionId: link.sessionId });
    case 'chat':
      return chatHref({ kind: 'session', sessionId: link.sessionId });
    case 'painting':
      return destinations.painting({ paintingId: link.paintingId });
    default:
      return undefined;
  }
}
