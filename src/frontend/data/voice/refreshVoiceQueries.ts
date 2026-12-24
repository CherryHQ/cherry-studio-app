import type { QueryClient } from '@tanstack/react-query';

import { queryKeys } from '../queryKeys';

/** Settings changes can affect dictation and audio attachments in an already open chat. */
export function refreshVoiceQueries(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: queryKeys.voice.all() });
}
