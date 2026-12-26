import type { ComponentType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { StartupFailureScreen } from '@/frontend/appShell/recovery';
import { reportAppFailure } from '@/shared/core/logger/appFailureReporting';

import { registerProfileFailure } from '../registerProfileFailure';

const mockReload = jest.fn<Promise<void>, [string]>();
const mockRegister = jest.fn<void, [ComponentType]>();
jest.mock('expo', () => ({
  registerRootComponent: (root: ComponentType) => mockRegister(root),
  reloadAppAsync: (reason: string) => mockReload(reason),
}));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: async () => true,
  hideAsync: async () => undefined,
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'SafeAreaProvider' }));
jest.mock('@cherrystudio/ui/shell', () => ({ NavigationFrame: { Root: 'Root' } }));
jest.mock('@cherrystudio/ui/layout', () => ({ ContentStack: 'ContentStack' }));
jest.mock('@/frontend/styles/global.css', () => ({}));
jest.mock('@/frontend/appShell/recovery', () => ({ StartupFailureScreen: () => null }));
jest.mock('@/shared/core/logger/appFailureReporting', () => ({ reportAppFailure: jest.fn() }));
jest.mock('@/frontend/i18n/i18n', () => ({
  initI18n: async () => {
    throw new Error('Translation unavailable');
  },
}));
// Keep the real startup and i18n entry points. Neither can pull in an account or a profile store.
jest.mock('@/frontend/data/CacheService', () => {
  throw new Error('Opened a profile cache before selecting a profile');
});
jest.mock('@/frontend/appShell/account', () => {
  throw new Error('Loaded account before selecting a profile');
});

test('offers only manual retry, even if translation initialization and the first reload fail', async () => {
  const error = new Error('Profile unavailable');
  registerProfileFailure(error);
  expect(mockRegister).toHaveBeenCalledTimes(1);
  const Root = mockRegister.mock.calls[0]![0];
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<Root />);
  });
  const failure = renderer.root.findByType(StartupFailureScreen);
  expect(failure.props.error).toBe(error);
  expect(failure.props.onSignOut).toBeUndefined();
  expect(failure.props.onReportDiagnostics).toBeUndefined();
  expect(mockReload).not.toHaveBeenCalled();
  const failedReload = new Error('Reload unavailable');
  mockReload.mockRejectedValueOnce(failedReload).mockResolvedValueOnce(undefined);
  await Promise.all([failure.props.onRetry(), failure.props.onRetry()]);
  expect(mockReload).toHaveBeenCalledTimes(1);
  expect(reportAppFailure).toHaveBeenCalledWith(failedReload, {
    module: 'AppBootstrap',
    operation: 'profile.reload',
  });
  await failure.props.onRetry();
  expect(mockReload).toHaveBeenCalledTimes(2);
  act(() => renderer.unmount());
});
