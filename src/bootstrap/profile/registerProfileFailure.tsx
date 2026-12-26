import { NavigationFrame } from '@cherrystudio/ui/shell';
import { registerRootComponent, reloadAppAsync } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { Suspense, use } from 'react';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { StartupFailureScreen } from '@/frontend/appShell/recovery';
import { StartupCoordinator } from '@/frontend/appShell/startup';
import { initI18n } from '@/frontend/i18n/runtime';

import '@/frontend/styles/global.css';
import { reportAppFailure } from '@/shared/core/logger/appFailureReporting';

/** A failed selection must never load routes or open the default profile's stores. */
export function registerProfileFailure(error: unknown) {
  reportAppFailure(error, { module: 'AppBootstrap', operation: 'profile.select' });
  void SplashScreen.preventAutoHideAsync().catch(() => undefined);
  // Use the device language. No preference store can be read yet.
  const translations = Promise.resolve()
    .then(() => initI18n())
    .catch(() => undefined);
  let reloading = false;

  async function retry() {
    if (reloading) return;
    reloading = true;
    try {
      // Re-enter selection in a fresh runtime with exactly one registered root.
      await reloadAppAsync('Retry profile selection');
    } catch (reloadError) {
      reloading = false;
      reportAppFailure(reloadError, { module: 'AppBootstrap', operation: 'profile.reload' });
    }
  }

  function ProfileFailure() {
    use(translations);
    return (
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <NavigationFrame.Root>
          <StartupCoordinator bootstrapReady>
            <StartupFailureScreen
              error={error instanceof Error ? error : undefined}
              onRetry={retry}
            />
          </StartupCoordinator>
        </NavigationFrame.Root>
      </SafeAreaProvider>
    );
  }

  registerRootComponent(() => (
    <Suspense fallback={null}>
      <ProfileFailure />
    </Suspense>
  ));
}
