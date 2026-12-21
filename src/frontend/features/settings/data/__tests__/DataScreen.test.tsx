import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DataScreen } from '../DataScreen';

const mockCreate = jest.fn(async () => {});
let mockPhase = 'idle';
let mockTurns = 0;

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => (options ? key + options.count : key),
  }),
}));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({}) }));
jest.mock('@/frontend/hooks/useBackupState', () => ({
  useBackupState: () => ({
    backup: { isAvailable: () => true, createBackup: mockCreate },
    state: { phase: mockPhase },
  }),
}));
jest.mock('@/frontend/appShell/backup', () => ({
  backupContentNoticeKey: () => 'backup.sensitive',
  useBackupErrorReporter: () => jest.fn(),
  useBackupReminder: () => ({ shouldRemind: mockTurns > 0, turnCount: mockTurns }),
}));
jest.mock('../LocalStorageSection', () => ({ LocalStorageSection: () => null }));
jest.mock('../cloud', () => ({ CLOUD_BACKUP_SETTINGS_KEY: ['cloud-backup-settings'] }));
jest.mock('../../components/SettingsScrollPage', () => ({
  SettingsScrollPage: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@cherrystudio/ui/components', () => ({
  Button: () => null,
  Section: Object.assign(() => null, { Item: () => null }),
  RecoveryNotice: ({ actions }: { actions: ReactNode }) => actions,
}));

test('keeps the warning visible and offers the existing create action only for a due reminder', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<DataScreen />);
  });
  const warning = () => renderer.root.findByProps({ testID: 'settings-data-uninstall-warning' });
  const action = { testID: 'settings-data-backup-now' };
  expect(warning().props.message).toBe('backup.warning.manualBackup');
  expect(renderer.root.findAllByProps(action)).toHaveLength(0);
  mockTurns = 1200;
  act(() => renderer.update(<DataScreen />));
  expect(warning().props.message).toBe('backup.reminder.dataTurns1200');
  expect(renderer.root.findByProps(action).props.disabled).toBe(false);
  renderer.root.findByProps(action).props.onPress();
  expect(mockCreate).toHaveBeenCalledTimes(1);
  mockPhase = 'packing';
  act(() => renderer.update(<DataScreen />));
  expect(renderer.root.findByProps(action).props.disabled).toBe(true);
  act(() => renderer.unmount());
});
