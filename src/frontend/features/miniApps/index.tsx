import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import {
  Button,
  ContentState,
  Dialog,
  EmptyIllustration,
  type HeaderToolbarAction,
  Input,
  Section,
  TextField,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ScrollPage, StateRegion } from '@cherrystudio/ui/layout';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { chatHref, createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { MiniAppIcon, MiniAppInstallSheet } from '@/frontend/components/MiniApp';
import { useApiClient } from '@/frontend/data';
import { useMiniAppsList, useMiniAppInstaller } from '@/frontend/hooks/miniApps';
import { useI18n } from '@/frontend/i18n';
import { resolveLocalizedText, type MiniAppRecord } from '@/shared/miniApp';

import { MiniAppDetailSheet } from './MiniAppDetailSheet';

const EMPTY_APPS: readonly MiniAppRecord[] = [];

export function MiniAppsHubScreen() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { toast } = useToast();
  const api = useApiClient();
  const installer = useMiniAppInstaller(t);
  const dockClearance = useRootNavigationDockClearance();
  const listQuery = useMiniAppsList();

  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [urlDialogOpen, setUrlDialogOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const { inspect, loadingPreview, openRunner } = installer;
  const apps = listQuery.data ?? EMPTY_APPS;
  const pinnedApps = useMemo(() => apps.filter((item) => item.pinned), [apps]);
  const otherApps = useMemo(() => apps.filter((item) => !item.pinned), [apps]);
  const selectedApp = useMemo(
    () => (selectedAppId ? (apps.find((item) => item.id === selectedAppId) ?? null) : null),
    [apps, selectedAppId],
  );

  const handleCreateWithAi = useCallback(async () => {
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
  }, [api, router, t, toast]);

  const handlePickFile = useCallback(async () => {
    await inspect(async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
        type: '*/*',
      });
      if (picked.canceled || !picked.assets[0]) return null;
      const asset = picked.assets[0];
      return { kind: 'file', uri: asset.uri, filename: asset.name };
    });
  }, [inspect]);
  const handleInspectUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlError(t('miniApps.hub.urlRequired'));
      return;
    }
    setUrlError(null);
    if (await inspect({ kind: 'url', url: trimmed }, { onError: setUrlError })) {
      setUrlDialogOpen(false);
      setUrlInput('');
    }
  };
  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('miniApps.hub.getStartedTitle'),
        icon: PlusIcon,
        items: [
          {
            id: 'miniapps-create-ai',
            label: t('miniApps.hub.createWithAi'),
            onPress: () => void handleCreateWithAi(),
          },
          {
            disabled: loadingPreview,
            id: 'miniapps-import-file',
            label: t('miniApps.hub.installFromFile'),
            onPress: () => void handlePickFile(),
          },
          {
            disabled: loadingPreview,
            id: 'miniapps-import-url',
            label: t('miniApps.hub.installFromUrl'),
            onPress: () => {
              setUrlError(null);
              setUrlDialogOpen(true);
            },
          },
        ],
        key: 'miniapps-add',
        nativeIcon: require('@/assets/header-toolbar/plus.png'),
        testID: 'miniapps-header-add-button',
        type: 'menu',
      },
    ],
    [handleCreateWithAi, handlePickFile, loadingPreview, t],
  );

  const renderAppRow = (app: MiniAppRecord) => {
    const title = resolveLocalizedText(app.manifest.name, locale) || app.id;
    const description = resolveLocalizedText(app.manifest.description, locale);
    return (
      <Section.IdentityItem
        key={app.id}
        description={description || app.id}
        label={title}
        leading={<MiniAppIcon iconDataUrl={app.iconDataUrl} name={title} variant="row" />}
        onPress={() => openRunner(app.id)}
        prominence="strong"
        showChevron={false}
        testID={`miniapp-row-${app.id}`}
        trailing={
          <Button
            accessibilityLabel={t('miniApps.detail.manage')}
            icon={<EllipsisIcon />}
            onPress={() => setSelectedAppId(app.id)}
            shape="pill"
            size="xs"
            testID={`miniapp-manage-${app.id}`}
            variant="ghost"
          />
        }
      />
    );
  };

  return (
    <>
      <RouteHeader rightActions={rightActions} title={t('miniApps.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="page" testID="miniapps-hub">
        {listQuery.isPending ? (
          <StateRegion placement="center" spacing="page">
            <ContentState.Loading title={t('miniApps.runner.loading')} />
          </StateRegion>
        ) : listQuery.isError ? (
          <StateRegion placement="center" spacing="page">
            <ContentState.Error
              primaryAction={{
                children: t('common.retry'),
                onPress: () => void listQuery.refetch(),
              }}
              title={t('miniApps.error.loadFailed')}
            />
          </StateRegion>
        ) : apps.length === 0 ? (
          <StateRegion placement="center" spacing="page">
            <ContentState.Empty
              description={t('miniApps.hub.emptyDescription')}
              icon={<EmptyIllustration scene="collection" />}
              primaryAction={{
                children: t('miniApps.hub.createWithAi'),
                onPress: () => void handleCreateWithAi(),
              }}
              secondaryAction={{
                children: t('miniApps.hub.installFromFile'),
                disabled: loadingPreview,
                onPress: () => void handlePickFile(),
              }}
              title={t('miniApps.hub.emptyTitle')}
            />
          </StateRegion>
        ) : pinnedApps.length > 0 ? (
          <>
            <Section title={t('miniApps.hub.pinnedTitle')}>{pinnedApps.map(renderAppRow)}</Section>
            {otherApps.length > 0 ? (
              <Section title={t('miniApps.hub.installedTitle')}>
                {otherApps.map(renderAppRow)}
              </Section>
            ) : null}
          </>
        ) : (
          <Section>{otherApps.map(renderAppRow)}</Section>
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

      <MiniAppInstallSheet {...installer.sheetProps} />

      <MiniAppDetailSheet
        app={selectedApp}
        onClose={() => setSelectedAppId(null)}
        onOpenApp={openRunner}
        open={selectedApp !== null}
      />
    </>
  );
}

export { MiniAppDetailSheet } from './MiniAppDetailSheet';
export { MiniAppRunnerScreen } from './runner';
