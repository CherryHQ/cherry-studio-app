import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import UploadIcon from '@cherrystudio/app-icons/icons/upload';
import type { MiniAppRecord } from '@cherrystudio/mini-apps';
import {
  ActionMenu,
  Badge,
  Button,
  ContentState,
  Glyph,
  Section,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { ScrollPage, StateRegion } from '@cherrystudio/ui/layout';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { shareTextFile } from '@/frontend/appShell/fileExport/shareFile';
import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { InlineSearch } from '@/frontend/components/InlineSearch';
import { MiniAppBadge } from '@/frontend/components/MiniAppBadge';
import {
  readMiniAppArchiveFile,
  useMiniAppActions,
  useMiniAppsList,
} from '@/frontend/hooks/miniApps';

import { MiniAppEditSheet } from './components/MiniAppEditSheet';

const EMPTY_MINI_APPS: readonly MiniAppRecord[] = [];

function MiniAppRow({
  app,
  onDelete,
  onEdit,
  onExport,
  onOpen,
  onTogglePin,
}: {
  app: MiniAppRecord;
  onDelete: (app: MiniAppRecord) => void;
  onEdit: (app: MiniAppRecord) => void;
  onExport: (app: MiniAppRecord) => void;
  onOpen: (app: MiniAppRecord) => void;
  onTogglePin: (app: MiniAppRecord) => void;
}) {
  const { t } = useTranslation();

  const items = useMemo(
    () => [
      {
        id: 'open',
        label: t('miniApps.actions.open'),
        onPress: () => onOpen(app),
      },
      {
        id: 'pin',
        label: t(
          app.pinnedToMore ? 'miniApps.actions.unpinFromMore' : 'miniApps.actions.pinToMore',
        ),
        onPress: () => onTogglePin(app),
      },
      {
        id: 'edit',
        label: t('miniApps.actions.editDetails'),
        onPress: () => onEdit(app),
      },
      {
        id: 'export',
        label: t('miniApps.actions.exportArchive'),
        onPress: () => onExport(app),
      },
      {
        id: 'delete',
        label: t('common.delete'),
        destructive: true,
        onPress: () => onDelete(app),
      },
    ],
    [app, onDelete, onEdit, onExport, onOpen, onTogglePin, t],
  );

  return (
    <Section.IdentityItem
      description={app.description || app.sourceFilename || undefined}
      label={app.name}
      labelAccessory={<Badge label={`v${app.currentVersion}`} tone="neutral" />}
      leading={<MiniAppBadge icon={app.icon} tone={app.tone} />}
      onPress={() => onOpen(app)}
      testID={`mini-app-row-${app.id}`}
      trailing={
        <ActionMenu items={items}>
          <Button
            accessibilityLabel={t('common.more')}
            shape="icon"
            size="sm"
            testID={`mini-app-row-menu-${app.id}`}
            variant="ghost"
          >
            <Glyph icon={EllipsisIcon} tone="muted" />
          </Button>
        </ActionMenu>
      }
    />
  );
}

/** Hub listing all saved offline Mini Apps with search, pinning, `.cherryapp` import/export, and management. */
export function MiniAppsHubScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const dockClearance = useRootNavigationDockClearance();
  const actions = useMiniAppActions();
  const [searchText, setSearchText] = useState('');
  const [editingApp, setEditingApp] = useState<MiniAppRecord | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const listQuery = useMiniAppsList({ search: searchText.trim() || undefined });
  const apps = listQuery.data ?? EMPTY_MINI_APPS;
  const pinnedApps = useMemo(() => apps.filter((app) => app.pinnedToMore), [apps]);
  const otherApps = useMemo(() => apps.filter((app) => !app.pinnedToMore), [apps]);

  const handleOpen = useCallback(
    (app: MiniAppRecord) => {
      router.push({ pathname: '/mini-apps/[appId]', params: { appId: app.id } });
    },
    [router],
  );

  const handleTogglePin = useCallback(
    (app: MiniAppRecord) => {
      void actions
        .setPinned(app.id, !app.pinnedToMore)
        .then((updated) => {
          toast.show({
            label: t(updated.pinnedToMore ? 'miniApps.toast.pinned' : 'miniApps.toast.unpinned'),
            variant: 'success',
          });
        })
        .catch(() => {
          toast.show({ label: t('miniApps.toast.actionFailed'), variant: 'danger' });
        });
    },
    [actions, t, toast],
  );

  const handleExport = useCallback(
    (app: MiniAppRecord) => {
      void shareTextFile(async () => {
        const exported = await actions.exportArchive(app.id, { includeData: true });
        return {
          filename: exported.filename,
          mediaType: 'application/json',
          text: exported.content,
        };
      }).catch((error: unknown) => {
        toast.show({
          label: error instanceof Error ? error.message : t('miniApps.toast.exportFailed'),
          variant: 'danger',
        });
      });
    },
    [actions, t, toast],
  );

  const handleDelete = useCallback(
    (app: MiniAppRecord) => {
      alert.confirm({
        title: t('miniApps.delete.title'),
        description: t('miniApps.delete.description', { name: app.name }),
        confirmLabel: t('common.delete'),
        role: 'destructive',
        onConfirm: () => {
          void actions
            .delete(app.id)
            .then(() => {
              toast.show({ label: t('miniApps.delete.deletedToast'), variant: 'success' });
            })
            .catch(() => {
              toast.show({ label: t('miniApps.toast.actionFailed'), variant: 'danger' });
            });
        },
      });
    },
    [actions, alert, t, toast],
  );

  const handleImport = useCallback(async () => {
    if (isImporting) return;
    setIsImporting(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
        type: '*/*',
      });
      if (picked.canceled || !picked.assets[0]) return;
      const content = await readMiniAppArchiveFile(picked.assets[0].uri);
      const imported = await actions.importArchive(content);
      toast.show({
        label: t('miniApps.import.successToast', { name: imported.name }),
        variant: 'success',
      });
      router.push({ pathname: '/mini-apps/[appId]', params: { appId: imported.id } });
    } catch (error) {
      toast.show({
        label: error instanceof Error ? error.message : t('miniApps.import.failed'),
        variant: 'danger',
      });
    } finally {
      setIsImporting(false);
    }
  }, [actions, isImporting, router, t, toast]);

  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('miniApps.actions.importArchive'),
        disabled: isImporting,
        icon: UploadIcon,
        key: 'mini-apps-import',
        onPress: () => void handleImport(),
        testID: 'mini-apps-import-button',
        type: 'icon',
      },
    ],
    [handleImport, isImporting, t],
  );

  return (
    <>
      <RouteHeader rightActions={rightActions} title={t('miniApps.title')} />
      <ScrollPage bottomClearance={dockClearance} gap="section" testID="mini-apps-hub">
        <InlineSearch
          layout="embedded"
          onChangeText={setSearchText}
          onSubmit={setSearchText}
          placeholder={t('miniApps.searchPlaceholder')}
          testID="mini-apps-search"
          value={searchText}
        />

        {listQuery.isPending ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('miniApps.loading')} />
          </StateRegion>
        ) : listQuery.isError ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error
              primaryAction={{
                children: t('common.retry'),
                onPress: () => void listQuery.refetch(),
              }}
              title={t('miniApps.loadFailed')}
            />
          </StateRegion>
        ) : apps.length === 0 ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Empty
              description={t(
                searchText.trim() ? 'miniApps.emptySearchDescription' : 'miniApps.emptyDescription',
              )}
              primaryAction={
                searchText.trim()
                  ? undefined
                  : {
                      children: t('miniApps.actions.importArchive'),
                      onPress: () => void handleImport(),
                    }
              }
              title={t(searchText.trim() ? 'miniApps.emptySearchTitle' : 'miniApps.emptyTitle')}
            />
          </StateRegion>
        ) : (
          <>
            {pinnedApps.length > 0 ? (
              <Section title={t('miniApps.section.pinned')}>
                {pinnedApps.map((app) => (
                  <MiniAppRow
                    key={app.id}
                    app={app}
                    onDelete={handleDelete}
                    onEdit={setEditingApp}
                    onExport={handleExport}
                    onOpen={handleOpen}
                    onTogglePin={handleTogglePin}
                  />
                ))}
              </Section>
            ) : null}

            {otherApps.length > 0 ? (
              <Section title={t('miniApps.section.all')}>
                {otherApps.map((app) => (
                  <MiniAppRow
                    key={app.id}
                    app={app}
                    onDelete={handleDelete}
                    onEdit={setEditingApp}
                    onExport={handleExport}
                    onOpen={handleOpen}
                    onTogglePin={handleTogglePin}
                  />
                ))}
              </Section>
            ) : null}
          </>
        )}
      </ScrollPage>

      <MiniAppEditSheet app={editingApp} onClose={() => setEditingApp(null)} />
    </>
  );
}
