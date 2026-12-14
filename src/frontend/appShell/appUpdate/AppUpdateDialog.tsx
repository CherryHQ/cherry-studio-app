import { MarkdownText, type MarkdownTextProps } from '@cherrystudio/ui/components';
import { Button, Dialog, Spinner } from '@cherrystudio/ui/shell';
import { normalizeFontSizeStep, type TypographySizeStep } from '@cherrystudio/ui/utils';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, Platform, ScrollView, Text, View } from 'react-native';

import { useBackendModule } from '@/frontend/data/BackendProvider';
import { usePreference } from '@/frontend/data/hooks';
import { queryKeys } from '@/frontend/data/queryKeys';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type {
  ApkUpdateRelease,
  AppUpdateDownload,
  AppUpdateRelease,
} from '@/shared/contracts/appUpdate';

import { appUpdateReleaseNotesQueryOptions, useAppUpdateDownload } from './appUpdateQueries';

export type AppUpdateDialogActions = {
  cancel(): Promise<void>;
  close(): void;
  install(): Promise<void>;
  checkAndStart(): Promise<void>;
  openBrowserDownload(release: ApkUpdateRelease): Promise<void>;
  start(release: AppUpdateRelease): void;
};

const STORE_KEYS = {
  'app-store': 'appUpdate.openAppStore',
  'google-play': 'appUpdate.openGooglePlay',
  'domestic-stores': 'appUpdate.openStore',
} as const;

const FAILED_REASON_KEYS = {
  download: 'appUpdate.downloadFailed',
  verification: 'appUpdate.verificationFailed',
  incompatiblePackage: 'appUpdate.incompatiblePackage',
} as const;

/**
 * The single place an update is read and acted on: what changed, then the one next step for the
 * channel and the transfer.
 */
export function AppUpdateDialog({
  actions,
  release,
  requiredVersion = null,
}: {
  actions: AppUpdateDialogActions;
  release: AppUpdateRelease | null;
  requiredVersion?: string | null;
}) {
  const appUpdate = useBackendModule('appUpdate');
  const download = useAppUpdateDownload(appUpdate);
  // In the mandatory flow, show progress only for the user's selected release.
  const transfer =
    requiredVersion && download.status !== 'idle' && download.release.id !== release?.id
      ? ({ status: 'idle' } as const)
      : download;
  // Keep the last release on screen while the dialog animates closed.
  const [shown, setShown] = useState(release);
  if (release && release !== shown) setShown(release);
  const current = requiredVersion ? release : transfer.status === 'idle' ? shown : transfer.release;
  if (!current && !requiredVersion) return null;

  return (
    <AppUpdateDialogContent
      actions={actions}
      current={current}
      open={requiredVersion !== null || release !== null}
      requiredVersion={requiredVersion}
      transfer={transfer}
    />
  );
}

/**
 * Dialog children render through a portal outside the app providers, so every provider-backed
 * hook stays here and the children receive plain values.
 */
function AppUpdateDialogContent({
  actions,
  current,
  open,
  requiredVersion,
  transfer,
}: {
  actions: AppUpdateDialogActions;
  current: AppUpdateRelease | null;
  open: boolean;
  requiredVersion: string | null;
  transfer: AppUpdateDownload;
}) {
  const appUpdate = useBackendModule('appUpdate');
  const [fontSizeStep] = usePreference('ui.font_size_step');
  const { t, i18n } = useTranslation();
  const selectionMenuLabels = useMemo(
    () => ({
      copy: t('common.copy'),
      copyAsMarkdown: t('common.copyAsMarkdown'),
      copyCell: t('common.copyCell'),
      copyRow: t('common.copyRow'),
    }),
    [t],
  );
  const checking = useIsFetching({ queryKey: queryKeys.appUpdate.latest(appUpdate.channel) }) > 0;
  const notes = useQuery({
    ...appUpdateReleaseNotesQueryOptions(appUpdate, current, i18n.language),
    enabled: open && current !== null,
  });

  const dismiss = () => {
    if (!requiredVersion) {
      actions.close();
    } else if (Platform.OS === 'android') {
      void actions.cancel();
      BackHandler.exitApp();
    }
  };
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
      open={open}
      testID="app-update-dialog"
      title={
        requiredVersion
          ? t('appUpdate.required', { version: requiredVersion })
          : current?.latestVersion
            ? t('appUpdate.foundVersion', { version: current.latestVersion })
            : t('appUpdate.confirmTitle')
      }
    >
      {current ? (
        <>
          <Text className="text-sm text-muted-foreground">
            {t('appUpdate.currentVersion', { version: current.currentVersion })}
          </Text>
          <ReleaseNotes
            markdown={
              current.channel === 'apk' ||
              (current.channel === 'domestic-stores' && current.notesSource !== 'store')
            }
            fontSizeStep={normalizeFontSizeStep(fontSizeStep)}
            loading={notes.isPending}
            notes={notes.data ?? null}
            selectionMenuLabels={selectionMenuLabels}
          />
          <AppUpdateDialogActionsView
            actions={actions}
            checking={checking}
            release={current}
            transfer={transfer}
            required={!!requiredVersion}
          />
        </>
      ) : (
        <Button
          loading={checking}
          onPress={() => void actions.checkAndStart()}
          testID="app-update-start"
        >
          {t(
            appUpdate.channel && appUpdate.channel !== 'apk'
              ? STORE_KEYS[appUpdate.channel]
              : 'appUpdate.download',
          )}
        </Button>
      )}
      {requiredVersion && Platform.OS === 'android' && (
        <Button onPress={dismiss} variant="ghost">
          {t('appUpdate.exit')}
        </Button>
      )}
    </Dialog>
  );
}

function ReleaseNotes({
  markdown,
  fontSizeStep,
  loading,
  notes,
  selectionMenuLabels,
}: {
  markdown: boolean;
  fontSizeStep: TypographySizeStep;
  loading: boolean;
  notes: string | null;
  selectionMenuLabels: NonNullable<MarkdownTextProps['selectionMenuLabels']>;
}) {
  if (loading) {
    return (
      <View className="h-16 items-center justify-center">
        <Spinner size="sm" />
      </View>
    );
  }
  if (!notes) return null;
  // Notes scroll inside a bounded region so the actions below stay in view.
  return (
    <ScrollView className="max-h-80" nestedScrollEnabled showsVerticalScrollIndicator={false}>
      {/* GitCode and GitHub publish Markdown; store listings publish plain text with line breaks. */}
      {markdown ? (
        <MarkdownText
          fontSizeStep={fontSizeStep}
          markdown={notes}
          onLinkPress={(url) => void openExternalUrl(url)}
          selectable={false}
          selectionMenuLabels={selectionMenuLabels}
        />
      ) : (
        <Text className="text-base text-foreground">{notes}</Text>
      )}
    </ScrollView>
  );
}

function AppUpdateDialogActionsView({
  actions,
  checking,
  release,
  required,
  transfer,
}: {
  actions: AppUpdateDialogActions;
  checking: boolean;
  release: AppUpdateRelease;
  required: boolean;
  transfer: AppUpdateDownload;
}) {
  const { t } = useTranslation();
  const later = !required && (
    <Button onPress={actions.close} testID="app-update-later" variant="ghost">
      {t('appUpdate.later')}
    </Button>
  );

  switch (transfer.status) {
    case 'downloading':
    case 'verifying': {
      const percent =
        transfer.status === 'downloading' && transfer.totalBytes
          ? Math.min(100, Math.floor((100 * transfer.receivedBytes) / transfer.totalBytes))
          : null;
      return (
        <View className="gap-3">
          {percent === null ? (
            <View className="h-6 flex-row items-center gap-3">
              <Spinner size="sm" />
              <Text className="text-sm text-muted-foreground">
                {t(
                  transfer.status === 'verifying' ? 'appUpdate.verifying' : 'appUpdate.downloading',
                )}
              </Text>
            </View>
          ) : (
            <View
              accessibilityLabel={t('appUpdate.downloading')}
              accessibilityRole="progressbar"
              accessibilityValue={{ max: 100, min: 0, now: percent }}
              className="h-6 flex-row items-center gap-3"
            >
              <View className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                <View
                  className="h-full rounded-full bg-foreground"
                  style={{ width: `${percent}%` }}
                />
              </View>
              <Text className="w-10 text-right text-sm tabular-nums text-muted-foreground">
                {percent}%
              </Text>
            </View>
          )}
          {!required && (
            <>
              <Button onPress={actions.close} testID="app-update-later" variant="secondary">
                {t('appUpdate.downloadInBackground')}
              </Button>
              <Button onPress={() => void actions.cancel()} variant="ghost">
                {t('appUpdate.cancelDownload')}
              </Button>
            </>
          )}
        </View>
      );
    }
    case 'ready':
      return (
        <View className="gap-3">
          <Text className="text-sm text-muted-foreground">{t('appUpdate.installDescription')}</Text>
          <Button onPress={() => void actions.install()} testID="app-update-install">
            {t('appUpdate.install')}
          </Button>
          {later}
        </View>
      );
    case 'failed': {
      const incompatible = transfer.reason === 'incompatiblePackage';
      const retryButton = (
        <Button
          disabled={checking}
          loading={checking}
          onPress={() => void actions.checkAndStart()}
          testID="app-update-retry"
          variant={incompatible ? 'secondary' : 'default'}
        >
          {t('appUpdate.retryDownload')}
        </Button>
      );
      const browserDownloadButton = (
        <Button
          disabled={checking}
          onPress={() => void actions.openBrowserDownload(transfer.release)}
          testID="app-update-browser-download"
          variant={incompatible ? 'default' : 'secondary'}
        >
          {t('appUpdate.downloadInBrowser')}
        </Button>
      );
      return (
        <View className="gap-3">
          <Text className="text-sm text-error">{t(FAILED_REASON_KEYS[transfer.reason])}</Text>
          {incompatible ? (
            <>
              {browserDownloadButton}
              {retryButton}
            </>
          ) : (
            <>
              {retryButton}
              {browserDownloadButton}
            </>
          )}
          {later}
        </View>
      );
    }
    case 'idle':
      return (
        <View className="gap-3">
          <Button onPress={() => actions.start(release)} testID="app-update-start">
            {t(release.channel === 'apk' ? 'appUpdate.download' : STORE_KEYS[release.channel])}
          </Button>
          {later}
        </View>
      );
  }
}
