import { useQuery } from '@tanstack/react-query';

import { queryKeys, useApiClient } from '@/frontend/data';
import { AI_USAGE_RECORD_MAX_LIMIT } from '@/shared/data/api/schemas/aiUsageRecords';
import type { AiUsageRecordEntry } from '@/shared/data/types/aiUsageRecord';

/** Mounted only while a message's detail sheet is open. */
export function useMessageUsageRecords(messageId: string) {
  const api = useApiClient();
  const filter = { messageId, messageKind: 'agent-session', sortOrder: 'asc' } as const;
  const query = useQuery({
    queryKey: [...queryKeys.aiUsageRecords.list(filter), 'message-detail'],
    queryFn: async ({ signal }) => {
      const records: AiUsageRecordEntry[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.get('/ai-usage-records', {
          query: { ...filter, limit: AI_USAGE_RECORD_MAX_LIMIT, cursor },
          signal,
        });
        signal.throwIfAborted();
        records.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor !== undefined);
      return records;
    },
  });

  return {
    error: query.error ?? undefined,
    isLoading: query.isFetching,
    records: query.error ? [] : (query.data ?? []),
    refresh: query.refetch,
  };
}
