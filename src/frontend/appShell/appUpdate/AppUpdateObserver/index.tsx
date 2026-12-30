import { useOverlayNavigation } from '@cherrystudio/ui/shell';
import { useQuery } from '@tanstack/react-query';
import { usePathname } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { isAccountRoute, useAccount } from '@/frontend/appShell/account';
import { useFirstUseAdmission } from '@/frontend/appShell/navigation';
import { usePrivacyConsentPending } from '@/frontend/appShell/privacy';
import { useSystemEntryReceiving } from '@/frontend/appShell/systemEntry';
import { useBackendModule } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { AppUpdateRelease } from '@/shared/contracts/appUpdate';

import { appUpdateQueryOptions } from '../appUpdateQueries';

const REMINDER_INTERVAL_MS = 24 * 60 * 60 * 1000;

function isExcludedStartupRoute(pathname: string): boolean {
  return (
    pathname === '' ||
    pathname === '/onboarding' ||
    pathname.startsWith('/onboarding/') ||
    isAccountRoute(pathname) ||
    /\/(?:oauth-)?callback$/.test(pathname) ||
    pathname === '/share' ||
    pathname === '/share-destination'
  );
}

function isWithinReminderCooldown(releaseId: string, now: number): boolean {
  const previous = cacheService.getPersist('app_update.last_reminder');
  return (
    previous?.releaseId === releaseId &&
    now >= previous.remindedAt &&
    now - previous.remindedAt < REMINDER_INTERVAL_MS
  );
}

/**
 * Mounted after startup idle while no mandatory update is active. Tracks main-UI entry and
 * background transitions immediately, performs one silent asynchronous channel check once
 * `canCheck` confirms the mandatory check passed and the user is in an admitted main screen,
 * opens the cancelable update dialog if not throttled within 24 hours, and unmounts permanently
 * for the rest of the launch so foreground resumes never prompt.
 */
export function AppUpdateObserver({
  backgroundedBeforeIdle = false,
  canCheck = true,
  onOpen,
  onSettled,
}: {
  backgroundedBeforeIdle?: boolean;
  canCheck?: boolean;
  onOpen: (release: AppUpdateRelease) => void;
  onSettled: () => void;
}) {
  const appUpdate = useBackendModule('appUpdate');
  const overlays = useOverlayNavigation();
  const hasOverlay = useSyncExternalStore(
    overlays.subscribe,
    overlays.hasOverlays,
    overlays.hasOverlays,
  );
  const { state: account } = useAccount();
  const admission = useFirstUseAdmission();
  const privacyPending = usePrivacyConsentPending();
  const receivingShare = useSystemEntryReceiving();
  const pathname = usePathname();
  const [appState, setAppState] = useState(getAppState);
  const [hasEnteredMainUi, setHasEnteredMainUi] = useState(false);

  const settledRef = useRef(false);
  const enteredMainUiRef = useRef(false);
  const checkedInitialBackgroundRef = useRef(false);

  const settle = useCallback(() => {
    if (settledRef.current) return;
    settledRef.current = true;
    onSettled();
  }, [onSettled]);

  const isActive = appState === 'active';
  const isRouteSettled = pathname !== '' && !account.isRestoringSession && admission !== 'checking';
  const isMainUi =
    !privacyPending &&
    admission === 'admitted' &&
    !account.isRestoringSession &&
    !(account.isEnterprise && account.needsSignIn) &&
    !receivingShare &&
    !isExcludedStartupRoute(pathname);

  useEffect(() => {
    const handleAppStateChange = (nextState: ReturnType<typeof getAppState>) => {
      if (!nextState) return;
      setAppState(nextState);
      if (nextState === 'background' && enteredMainUiRef.current) {
        settle();
      }
    };
    const subscription = observeAppLifecycle({
      onChange: handleAppStateChange,
    });
    handleAppStateChange(getAppState());
    return () => subscription.remove();
  }, [settle]);

  useEffect(() => {
    if (settledRef.current) return;
    if (!appUpdate.isEnabled) {
      settle();
      return;
    }
    if (!checkedInitialBackgroundRef.current && isRouteSettled) {
      checkedInitialBackgroundRef.current = true;
      // Abandon the startup offer if the user launched on a main screen and backgrounded before
      // idle mounted this observer, while still allowing onboarding/SSO browser redirects.
      if (backgroundedBeforeIdle && isMainUi) {
        settle();
        return;
      }
    }
    if (!isMainUi) return;
    // Abandon the startup offer if this launch was already backgrounded before idle mounted on a
    // main screen, so a later foreground resume never prompts.
    if (appState === 'background') {
      settle();
      return;
    }
    if (isActive && !enteredMainUiRef.current) {
      enteredMainUiRef.current = true;
      setHasEnteredMainUi(true);
    }
  }, [appState, appUpdate, backgroundedBeforeIdle, isActive, isMainUi, isRouteSettled, settle]);

  const { data, status } = useQuery({
    ...appUpdateQueryOptions(appUpdate),
    enabled: canCheck && hasEnteredMainUi && !privacyPending && appUpdate.isEnabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  useEffect(() => {
    if (settledRef.current || !canCheck || !hasEnteredMainUi) return;
    if (status === 'error') {
      settle();
      return;
    }
    if (status !== 'success') return;
    if (data.status !== 'available' || appUpdate.getDownload().status !== 'idle') {
      settle();
      return;
    }
    if (isWithinReminderCooldown(data.id, Date.now())) {
      settle();
      return;
    }
    if (!isActive || !isMainUi || hasOverlay) return;
    settledRef.current = true;
    onOpen(data);
    onSettled();
  }, [
    appUpdate,
    canCheck,
    data,
    hasEnteredMainUi,
    hasOverlay,
    isActive,
    isMainUi,
    onOpen,
    onSettled,
    settle,
    status,
  ]);

  return null;
}
