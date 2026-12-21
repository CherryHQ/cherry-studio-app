import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import UploadIcon from '@cherrystudio/app-icons/icons/upload';
import {
  Badge,
  Button,
  ContentState,
  Dialog,
  Input,
  Section,
  TextField,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { Inline, ScrollPage, StateRegion } from '@cherrystudio/ui/layout';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { chatHref, createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import {
  MiniAppIcon,
  MiniAppInstallSheet,
  type MiniAppInstallConfirmOptions,
} from '@/frontend/components/MiniApp';
import { useApiClient, useBackendModule } from '@/frontend/data';
import { useMiniAppsList } from '@/frontend/hooks/miniApps';
import { resolveLocalizedText, type MiniAppPreview, type MiniAppRecord } from '@/shared/miniApp';

import { MiniAppDetailSheet } from './MiniAppDetailSheet';

type PendingInstallSource =
  | { kind: 'file'; uri: string; filename?: string }
  | { kind: 'url'; url: string };

const EMPTY_APPS: readonly MiniAppRecord[] = [];

export function MiniAppsHubScreen() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const router = useRouter();
  const { toast } = useToast();
  const api = useApiClient();
  const miniApps = useBackendModule('miniApps');
  const dockClearance = useRootNavigationDockClearance();
  const listQuery = useMiniAppsList();

  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [urlDialogOpen, setUrlDialogOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [pendingSource, setPendingSource] = useState<PendingInstallSource | null>(null);
  const [preview, setPreview] = useState<MiniAppPreview | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  const apps = listQuery.data ?? EMPTY_APPS;
  const pinnedApps = useMemo(() => apps.filter((item) => item.pinned), [apps]);
  const otherApps = useMemo(() => apps.filter((item) => !item.pinned), [apps]);
  const selectedApp = useMemo(
    () => (selectedAppId ? (apps.find((item) => item.id === selectedAppId) ?? null) : null),
    [apps, selectedAppId],
  );

  const openRunner = (appId: string) => {
    router.push({ pathname: '/mini-apps/[appId]', params: { appId } });
  };

  const handleCreateWithAi = async () => {
    try {
      const response = await api.get('/agents', { query: { limit: 1 } });
      const agentId = response.items[0]?.id;
      if (!agentId) {
        router.push('/agents');
        return;
      }
      router.push(
        chatHref({
          kind: 'draft',
          agentId,
          composerHandoff: createChatComposerHandoff({
            attachments: [],
            draft: t('miniApps.hub.createPrompt'),
          }),
        }),
      );
    } catch {
      toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
    }
  };

  const handlePickFile = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
        type: '*/*',
      });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      setLoadingPreview(true);
      setInstallError(null);
      const nextPreview = await miniApps.previewFromFile({
        uri: asset.uri,
        filename: asset.name,
      });
      setPendingSource({ kind: 'file', uri: asset.uri, filename: asset.name });
      setPreview(nextPreview);
    } catch (error) {
      toast.show({
        label: error instanceof Error ? error.message : t('miniApps.error.loadFailed'),
        variant: 'danger',
      });
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleInspectUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlError(t('miniApps.hub.urlRequired'));
      return;
    }
    setLoadingPreview(true);
    setUrlError(null);
    setInstallError(null);
    try {
      const nextPreview = await miniApps.previewFromUrl({ url: trimmed });
      setUrlDialogOpen(false);
      setUrlInput('');
      setPendingSource({ kind: 'url', url: trimmed });
      setPreview(nextPreview);
    } catch (error) {
      setUrlError(error instanceof Error ? error.message : t('miniApps.error.loadFailed'));
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmInstall = async (options: MiniAppInstallConfirmOptions) => {
    if (!pendingSource) return;
    setInstalling(true);
    setInstallError(null);
    try {
      const installed =
        pendingSource.kind === 'file'
          ? await miniApps.installFromFile(
              { uri: pendingSource.uri, filename: pendingSource.filename },
              {
                grantedOptionalPermissions: options.grantedOptionalPermissions,
                clearExistingData: options.clearExistingData,
              },
            )
          : await miniApps.installFromUrl(
              { url: pendingSource.url },
              {
                grantedOptionalPermissions: options.grantedOptionalPermissions,
                clearExistingData: options.clearExistingData,
              },
            );
      setPreview(null);
      setPendingSource(null);
      toast.show({ label: t('miniApps.install.success'), variant: 'success' });
      if (options.openAfterInstall) {
        openRunner(installed.id);
      }
    } catch (error) {
      setInstallError(error instanceof Error ? error.message : t('miniApps.error.installFailed'));
    } finally {
      setInstalling(false);
    }
  };

  const rightActions = useMemo(
    () => [
      {
        accessibilityLabel: t('miniApps.hub.installFromUrl'),
        icon: PlusIcon,
        key: 'miniapps-add-url',
        onPress: () => {
          setUrlError(null);
          setUrlDialogOpen(true);
        },
        testID: 'miniapps-header-add-button',
        type: 'icon' as const,
      },
    ],
    [t],
  );

  const renderAppRow = (app: MiniAppRecord) => {
    const title = resolveLocalizedText(app.manifest.name, locale) || app.id;
    const description = resolveLocalizedText(app.manifest.description, locale);
    return (
      <Section.Item
        key={app.id}
        description={description || app.id}
        label={title}
        leading={<MiniAppIcon iconDataUrl={app.iconDataUrl} name={title} variant="row" />}
        onPress={() => openRunner(app.id)}
        testID={`miniapp-row-${app.id}`}
        trailing={
          <Inline align="center" gap="compact">
            <Badge label={`v${app.manifest.version}`} />
            <Button
              accessibilityLabel={t('miniApps.detail.manage')}
              icon={<SlidersHorizontalIcon />}
              onPress={() => setSelectedAppId(app.id)}
              size="sm"
              testID={`miniapp-manage-${app.id}`}
              variant="ghost"
            />
          </Inline>
        }
      />
    );
  };

  return (
    <>
      <RouteHeader rightActions={rightActions} title={t('miniApps.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="miniapps-hub">
        <Section title={t('miniApps.hub.getStartedTitle')}>
          <Section.Item
            description={t('miniApps.hub.createWithAiDescription')}
            label={t('miniApps.hub.createWithAi')}
            leading={<SparklesIcon />}
            onPress={() => void handleCreateWithAi()}
            showChevron
            testID="miniapps-create-ai-row"
          />
          <Section.Item
            description={t('miniApps.hub.installFromFileDescription')}
            disabled={loadingPreview}
            label={t('miniApps.hub.installFromFile')}
            leading={<UploadIcon />}
            onPress={() => void handlePickFile()}
            showChevron
            testID="miniapps-import-file-row"
          />
          <Section.Item
            description={t('miniApps.hub.installFromUrlDescription')}
            disabled={loadingPreview}
            label={t('miniApps.hub.installFromUrl')}
            leading={<GlobeIcon />}
            onPress={() => {
              setUrlError(null);
              setUrlDialogOpen(true);
            }}
            showChevron
            testID="miniapps-import-url-row"
          />
        </Section>

        {listQuery.isPending ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('miniApps.runner.loading')} />
          </StateRegion>
        ) : listQuery.isError ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error
              primaryAction={{
                children: t('common.retry'),
                onPress: () => void listQuery.refetch(),
              }}
              title={t('miniApps.error.loadFailed')}
            />
          </StateRegion>
        ) : apps.length === 0 ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Empty
              description={t('miniApps.hub.emptyDescription')}
              primaryAction={{
                children: t('miniApps.hub.createWithAi'),
                onPress: () => void handleCreateWithAi(),
              }}
              title={t('miniApps.hub.emptyTitle')}
            />
          </StateRegion>
        ) : (
          <>
            {pinnedApps.length > 0 ? (
              <Section title={t('miniApps.hub.pinnedTitle')}>
                {pinnedApps.map(renderAppRow)}
              </Section>
            ) : null}
            {otherApps.length > 0 ? (
              <Section title={t('miniApps.hub.installedTitle')}>
                {otherApps.map(renderAppRow)}
              </Section>
            ) : null}
          </>
        )}
      </ScrollPage>

      <Dialog
        onOpenChange={setUrlDialogOpen}
        open={urlDialogOpen}
        testID="miniapps-url-dialog"
        title={t('miniApps.hub.installFromUrl')}
      >
        <TextField invalid={Boolean(urlError)} label={t('miniApps.hub.manifestUrlLabel')}>
          <Input
            accessibilityLabel={t('miniApps.hub.manifestUrlLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onChangeText={(text) => {
              setUrlInput(text);
              setUrlError(null);
            }}
            placeholder="https://example.com/my-app/manifest.json"
            testID="miniapps-url-input"
            value={urlInput}
          />
          {urlError ? <Typography.Caption tone="error">{urlError}</Typography.Caption> : null}
        </TextField>
        <Dialog.Actions>
          <Button
            disabled={loadingPreview}
            loading={loadingPreview}
            onPress={() => void handleInspectUrl()}
            size="lg"
            testID="miniapps-url-submit"
          >
            {t('miniApps.install.inspect')}
          </Button>
          <Button onPress={() => setUrlDialogOpen(false)} variant="secondary">
            {t('common.cancel')}
          </Button>
        </Dialog.Actions>
      </Dialog>

      <MiniAppInstallSheet
        error={installError}
        installing={installing}
        onClose={() => {
          setPreview(null);
          setPendingSource(null);
        }}
        onConfirm={(opts) => void handleConfirmInstall(opts)}
        open={preview !== null}
        preview={preview}
      />

      <MiniAppDetailSheet
        app={selectedApp}
        onClose={() => setSelectedAppId(null)}
        onOpenApp={openRunner}
        open={selectedApp !== null}
      />
    </>
  );
}
