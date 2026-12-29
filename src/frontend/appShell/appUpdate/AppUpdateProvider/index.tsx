import { useAlert, useToast } from '@cherrystudio/ui/shell';
import { isCancelledError, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Application from 'expo-application';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { usePrivacyConsentPending } from '@/frontend/appShell/privacy';
import { useAfterStartupIdle, useStartupCoverVisible } from '@/frontend/appShell/startup';
import { queryKeys, useBackendModule } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { useI18n } from '@/frontend/i18n';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { ApkUpdateRelease, AppUpdateRelease } from '@/shared/contracts/appUpdate';

import { AppUpdateDialog } from '../AppUpdateDialog';
import { AppUpdateObserver } from '../AppUpdateObserver';
import { appUpdateQueryOptions, appUpdateReleaseNotesQueryOptions } from '../appUpdateQueries';
import { reconcileAppUpdateNotifications } from '../notifications';
import { RequiredUpdateContext } from '../requiredUpdate';

const OPTIONAL_STARTUP_CHECK_IDLE_MS = 300;

const UNAVAILABLE_KEYS = {
  unsupported: 'appUpdate.unsupported',
  unknownVersion: 'appUpdate.unknownVersion',
  noRelease: 'appUpdate.noRelease',
  nativeUnavailable: 'appUpdate.nativeUnavailable',
  storefrontUnavailable: 'appUpdate.failed',
} as const;

type AppUpdateActions = {
  /** A manual check: opens the dialog for a known or newly found update, otherwise reports why not. */
  check(): Promise<void>;
};
const AppUpdateActionsContext = createContext<AppUpdateActions | null>(null);

function AppUpdateNotificationSync() {
  const appUpdate = useBackendModule('appUpdate');
  const { locale } = useI18n();
  const { data: result } = useQuery({
    ...appUpdateQueryOptions(appUpdate),
    enabled: false,
  });
  const release = result?.status === 'available' ? result : null;
  const { data: localizedNotes } = useQuery({
    ...appUpdateReleaseNotesQueryOptions(appUpdate, release, locale),
    enabled: release !== null,
  });

  useEffect(() => {
    const existing = cacheService.getPersist('app_update.notifications');
    const next = reconcileAppUpdateNotifications(existing, {
      result,
      notes: localizedNotes,
      installedVersion: Application.nativeApplicationVersion?.trim() || null,
      installedBuild: Application.nativeBuildVersion?.trim() || null,
      isEnabled: appUpdate.isEnabled,
      now: Date.now(),
    });
    cacheService.setPersist('app_update.notifications', next);
  }, [appUpdate.isEnabled, localizedNotes, result]);

  return null;
}

function StartupUpdateObserver({
  onOpenOptional,
  onRequiredVersionChange,
}: {
  onOpenOptional: (release: AppUpdateRelease) => void;
  onRequiredVersionChange: (version: string | null) => void;
}) {
  const appUpdate = useBackendModule('appUpdate');
  const privacyPending = usePrivacyConsentPending();
  const coverVisible = useStartupCoverVisible();
  const isStartupIdle = useAfterStartupIdle(OPTIONAL_STARTUP_CHECK_IDLE_MS);
  const [optionalSettled, setOptionalSettled] = useState(false);
  const [backgroundedBeforeIdle, setBackgroundedBeforeIdle] = useState(false);
  const { data: requiredVersion = null, status } = useQuery({
    queryKey: queryKeys.appUpdate.requiredVersion,
    queryFn: () => appUpdate.checkRequiredVersion(),
    enabled: !privacyPending && !coverVisible && appUpdate.isEnabled,
    staleTime: 'static',
    gcTime: Infinity,
    retry: false,
  });
  useEffect(() => {
    onRequiredVersionChange(requiredVersion);
  }, [onRequiredVersionChange, requiredVersion]);
  useEffect(() => {
    if (coverVisible || privacyPending || isStartupIdle || optionalSettled) return;
    const recordBackground = (nextState: ReturnType<typeof getAppState>) => {
      if (nextState === 'background') setBackgroundedBeforeIdle(true);
    };
    const subscription = observeAppLifecycle({ onChange: recordBackground });
    recordBackground(getAppState());
    return () => subscription.remove();
  }, [coverVisible, isStartupIdle, optionalSettled, privacyPending]);
  const handleSettled = useCallback(() => setOptionalSettled(true), []);

  const showObserver = !(
    optionalSettled ||
    !isStartupIdle ||
    coverVisible ||
    privacyPending ||
    status === 'error' ||
    requiredVersion !== null ||
    !appUpdate.isEnabled
  );
  return (
    <>
      {!coverVisible && !privacyPending ? <AppUpdateNotificationSync /> : null}
      {showObserver ? (
        <AppUpdateObserver
          backgroundedBeforeIdle={backgroundedBeforeIdle}
          canCheck={status === 'success'}
          onOpen={onOpenOptional}
          onSettled={handleSettled}
        />
      ) : null}
    </>
  );
}

/**
 * Shared decisions and the update dialog for a known release.
 * Availability and transfer subscriptions remain in leaf consumers.
 */
export function AppUpdateProvider({ children }: PropsWithChildren) {
  const appUpdate = useBackendModule('appUpdate');
  const queryClient = useQueryClient();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { t } = useI18n();
  const [release, setRelease] = useState<AppUpdateRelease | null>(null);
  const pendingCheck = useRef<Promise<void> | null>(null);

  const [requiredVersion, setRequiredVersion] = useState<string | null>(null);

  const openOptional = useCallback((next: AppUpdateRelease) => {
    // Never replace a prompt already being read, including two opens in the same render.
    setRelease((current) => current ?? next);
  }, []);

  useEffect(() => {
    if (!release || requiredVersion) return;
    cacheService.setPersist('app_update.last_reminder', {
      releaseId: release.id,
      remindedAt: Date.now(),
    });
  }, [release, requiredVersion]);

  const dialog = useMemo(() => {
    const close = () => setRelease(null);

    const install = async () => {
      try {
        const result = await appUpdate.install();
        // A rejected package returns the transfer to failed, which the dialog already shows.
        if (result === 'invalidPackage') return;
        if (!requiredVersion) close();
        if (result === 'opened') return;
        alert.confirm({
          title: t('appUpdate.installPermissionTitle'),
          description: t('appUpdate.installPermissionDescription'),
          confirmLabel: t('appUpdate.openSettings'),
          onConfirm: async () => {
            try {
              if (!(await appUpdate.requestInstallPermission())) {
                toast.show({ label: t('appUpdate.installPermissionDenied'), variant: 'warning' });
                return;
              }
              const retryResult = await appUpdate.install();
              if (retryResult === 'permissionRequired') {
                toast.show({ label: t('appUpdate.installPermissionDenied'), variant: 'warning' });
              } else if (retryResult === 'invalidPackage') {
                const current = appUpdate.getDownload();
                if (current.status === 'failed') setRelease(current.release);
              }
            } catch {
              toast.show({ label: t('appUpdate.installFailed'), variant: 'danger' });
            }
          },
        });
      } catch {
        toast.show({ label: t('appUpdate.installFailed'), variant: 'danger' });
      }
    };

    const start = (target: AppUpdateRelease) => {
      if (target.channel === 'apk') {
        // Transfer failures land in the download state; only a refused start rejects.
        void appUpdate.download(target).catch(() => {
          toast.show({ label: t('appUpdate.downloadFailed'), variant: 'danger' });
        });
        return;
      }
      if (!requiredVersion) close();
      void appUpdate.openStore(target).catch(() => {
        toast.show({ label: t('appUpdate.openFailed'), variant: 'danger' });
      });
    };

    /** Resolve the current release when the user starts an update or retries a failed transfer. */
    const checkAndStart = async () => {
      try {
        const result = await queryClient.fetchQuery(
          appUpdateQueryOptions(appUpdate, { force: true }),
        );
        if (result.status === 'available') {
          setRelease(result);
          start(result);
          return;
        }
        close();
        toast.show({
          label:
            result.status === 'upToDate'
              ? requiredVersion
                ? t('appUpdate.noRelease')
                : t('appUpdate.upToDate', { version: result.currentVersion })
              : t(UNAVAILABLE_KEYS[result.reason]),
        });
      } catch (error) {
        if (!isCancelledError(error))
          toast.show({ label: t('appUpdate.failed'), variant: 'danger' });
      }
    };

    const cancel = async () => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.appUpdate.latest(appUpdate.channel) }),
        appUpdate.cancelDownload(),
      ]);
    };

    const openBrowserDownload = async (target: ApkUpdateRelease) => {
      try {
        await appUpdate.openBrowserDownload(target);
        if (!requiredVersion) close();
      } catch {
        toast.show({ label: t('appUpdate.openDownloadFailed'), variant: 'danger' });
      }
    };

    return { cancel, close, install, checkAndStart, openBrowserDownload, start };
  }, [appUpdate, queryClient, alert, toast, t, requiredVersion]);

  const actions = useMemo<AppUpdateActions>(() => {
    const check = async () => {
      const transfer = appUpdate.getDownload();
      if (transfer.status !== 'idle') {
        openOptional(transfer.release);
        return;
      }
      const options = appUpdateQueryOptions(appUpdate);
      const recorded = queryClient.getQueryData(options.queryKey);
      if (recorded?.status === 'available' && recorded.channel !== 'app-store') {
        openOptional(recorded);
        return;
      }
      toast.show({ label: t('appUpdate.checking') });
      try {
        const result = await queryClient.fetchQuery(
          appUpdateQueryOptions(appUpdate, { force: true }),
        );
        if (result.status === 'available') openOptional(result);
        else if (result.status === 'upToDate') {
          toast.show({ label: t('appUpdate.upToDate', { version: result.currentVersion }) });
        } else toast.show({ label: t(UNAVAILABLE_KEYS[result.reason]) });
      } catch {
        toast.show({ label: t('appUpdate.failed'), variant: 'danger' });
      }
    };

    return {
      check: () => {
        // Share the complete action, including its feedback, across repeated taps and rerenders.
        pendingCheck.current ??= check().finally(() => {
          pendingCheck.current = null;
        });
        return pendingCheck.current;
      },
    };
  }, [appUpdate, openOptional, queryClient, toast, t]);

  return (
    <AppUpdateActionsContext value={actions}>
      <StartupUpdateObserver
        onOpenOptional={openOptional}
        onRequiredVersionChange={setRequiredVersion}
      />
      <RequiredUpdateContext value={requiredVersion !== null}>{children}</RequiredUpdateContext>
      <AppUpdateDialog actions={dialog} release={release} requiredVersion={requiredVersion} />
    </AppUpdateActionsContext>
  );
}

export function useAppUpdateActions() {
  const actions = use(AppUpdateActionsContext);
  if (!actions) throw new Error('AppUpdateProvider is missing');
  return actions;
}
