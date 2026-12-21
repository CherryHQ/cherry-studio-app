import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { queryKeys, useApiClient, useBackendModule, usePreference } from '@/frontend/data';

import { shouldShowBackupReminder } from './backupReminderPolicy';

const REMINDER_PREFERENCE = 'app.backup.reminder_dismissed_turns';
const STATS_PATH = '/agent-sessions/backup-turn-stats';

export function useRecordBackupCompletion() {
  const api = useApiClient();
  const [, update] = usePreference(REMINDER_PREFERENCE);
  return () => {
    // Reminder bookkeeping never changes the outcome of an export.
    void api
      .get(STATS_PATH)
      .then(({ totalUserTurns }) => update(totalUserTurns))
      .catch(() => {});
  };
}

export function useBackupReminder(sessionId?: string) {
  const router = useRouter();
  const available = useBackendModule('backup').isAvailable();
  const [dismissedTurns, update] = usePreference(REMINDER_PREFERENCE);
  const api = useApiClient();
  const { data } = useQuery({
    queryFn: ({ signal }) => api.get(STATS_PATH, { query: { sessionId }, signal }),
    networkMode: 'always',
    queryKey: queryKeys.agentSessions.backupTurnStats(sessionId),
    enabled: available,
    staleTime: 0,
  });
  const decision = shouldShowBackupReminder({
    dismissedTurns,
    totalUserTurns: available && data ? data.totalUserTurns : 0,
    sessionUserTurns: available && data ? data.sessionUserTurns : 0,
  });
  return {
    ...decision,
    dismiss: () => {
      if (data) void update(data.totalUserTurns).catch(() => {});
    },
    openBackupSettings: () => router.push('/settings/data'),
  };
}
