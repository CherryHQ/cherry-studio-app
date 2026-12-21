import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useRecordBackupCompletion } from '@/frontend/appShell/backup';
import { queryKeys } from '@/frontend/data';

import { BackupReminderBanner } from '../BackupReminderBanner';

const mockPush = jest.fn();
const mockUpdate = jest.fn(async (_turns: number) => {});
const mockGet = jest.fn(async () => ({ totalUserTurns: 75, sessionUserTurns: 49 }));
let mockAvailable = true;

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, { count } = { count: 0 }) => key + count }),
}));
jest.mock('@/frontend/appShell/backup', () =>
  jest.requireActual('@/frontend/appShell/backup/useBackupReminder'),
);
jest.mock('@/frontend/data', () => ({
  queryKeys: jest.requireActual('@/frontend/data/queryKeys').queryKeys,
  useBackendModule: () => ({ isAvailable: () => mockAvailable }),
  usePreference: (key: string) => {
    expect(key).toBe('app.backup.reminder_dismissed_turns');
    return [0, mockUpdate];
  },
  useApiClient: () => ({ get: mockGet }),
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  ActionRow: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@cherrystudio/ui/components', () => ({
  Button: ({ children }: { children: ReactNode }) => children,
  RecoveryNotice: ({ message, actions }: { message: string; actions: ReactNode }) => (
    <>
      {message}
      {actions}
    </>
  ),
}));

let renderer: ReactTestRenderer;
let client: QueryClient;
function ExportAction(_props: { onComplete: () => void }) {
  return null;
}
function Screen() {
  const record = useRecordBackupCompletion();
  return (
    <>
      <ExportAction onComplete={record} />
      <BackupReminderBanner sessionId="session-1" />
    </>
  );
}
beforeEach(async () => {
  jest.clearAllMocks();
  client = new QueryClient();
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={client}>
        <Screen />
      </QueryClientProvider>,
    );
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  client.clear();
  mockAvailable = true;
});

test('refreshes at the threshold and uses the global count when snoozed', async () => {
  expect(renderer.toJSON()).toBeNull();
  mockGet.mockResolvedValueOnce({ sessionUserTurns: 50, totalUserTurns: 76 });
  await act(async () => {
    await client.invalidateQueries({ queryKey: queryKeys.agentSessions.all() });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(mockGet).toHaveBeenCalledWith(
    '/agent-sessions/backup-turn-stats',
    expect.objectContaining({ query: { sessionId: 'session-1' } }),
  );
  expect(renderer.toJSON()).toContain('backup.reminder.sessionTurns50');
  renderer.root.findByProps({ testID: 'chat-backup-reminder-action' }).props.onPress();
  expect(mockPush).toHaveBeenCalledWith('/settings/data');
  renderer.root.findByProps({ testID: 'chat-backup-reminder-dismiss' }).props.onPress();
  expect(mockUpdate).toHaveBeenCalledWith(76);
});

test('records an updated global milestone after export', async () => {
  await act(async () => renderer.root.findByType(ExportAction).props.onComplete());
  expect(mockGet).toHaveBeenLastCalledWith('/agent-sessions/backup-turn-stats');
  expect(mockUpdate).toHaveBeenCalledWith(75);
});

test('hides actions when backups are unavailable even if cached counts qualify', async () => {
  mockAvailable = false;
  await act(async () => {
    client.setQueryData(queryKeys.agentSessions.backupTurnStats('session-1'), {
      sessionUserTurns: 1200,
      totalUserTurns: 1200,
    });
    renderer.update(
      <QueryClientProvider client={client}>
        <BackupReminderBanner sessionId="session-1" />
      </QueryClientProvider>,
    );
  });
  expect(renderer.toJSON()).toBeNull();
});
