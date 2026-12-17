import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  ContentState,
  DocumentReader,
  WebSurface,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { PageContainer, StateRegion } from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { shareTextFile } from '@/frontend/appShell/fileExport/shareFile';
import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { chatHref, createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { useBackendModule } from '@/frontend/data';
import { useAgentsApi } from '@/frontend/hooks/agent';
import {
  useMiniAppActions,
  useMiniAppDetail,
  useMiniAppWebViewBridge,
} from '@/frontend/hooks/miniApps';
import { miniAppErrorMessage } from '@/frontend/utils/miniAppFeedback';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import type { MiniAppDetail } from '@/shared/contracts/miniApps';
import { miniAppNavigationAction } from '@/shared/miniApps';

import { MiniAppEditSheet } from './components/MiniAppEditSheet';
import { MiniAppHistorySheet } from './components/MiniAppHistorySheet';
import { prepareMiniAppEdit } from './prepareMiniAppEdit';

// Route every navigation attempt through `miniAppNavigationAction` so external requests are blocked.
const ORIGIN_WHITELIST = ['*'];

// The bridge and its WebView must share a lifetime, including source toggles and retries.
function MiniAppWebView({ detail, onFailure }: { detail: MiniAppDetail; onFailure: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const handleNotify = useCallback(
    (notice: { message: string; tone: 'default' | 'success' | 'danger' }) => {
      toast.show({
        label: notice.message,
        variant: notice.tone,
      });
    },
    [toast],
  );

  const { handleLoadStart, handleLoadEnd, handleMessage, source, webViewRef } =
    useMiniAppWebViewBridge({
      appId: detail.app.id,
      appName: detail.app.name,
      version: detail.app.currentVersion,
      html: detail.html,
      onNotify: handleNotify,
    });

  return (
    <WebSurface
      ref={webViewRef}
      surface="page"
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      contentMode="mobile"
      geolocationEnabled={false}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      mediaCapturePermissionGrantType="deny"
      onContentProcessDidTerminate={onFailure}
      onError={onFailure}
      onLoadStart={handleLoadStart}
      onLoadEnd={handleLoadEnd}
      onMessage={({ nativeEvent }) => void handleMessage(nativeEvent.data)}
      onOpenWindow={() => {}}
      onRenderProcessGone={onFailure}
      onShouldStartLoadWithRequest={({ url, isTopFrame }) =>
        miniAppNavigationAction(url, source.baseUrl, isTopFrame) === 'allow'
      }
      originWhitelist={ORIGIN_WHITELIST}
      renderLoading={() => (
        <StateRegion placement="cover" spacing="panel">
          <ContentState.Loading title={t('miniApps.runner.loading')} />
        </StateRegion>
      )}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      source={source}
      startInLoadingState
      thirdPartyCookiesEnabled={false}
    />
  );
}

function MiniAppRunnerBody({ detail }: { detail: MiniAppDetail }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const actions = useMiniAppActions();
  const agents = useAgentsApi();
  const files = useBackendModule('file');

  const [historyOpen, setHistoryOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [isSourceVisible, setIsSourceVisible] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  const handleReload = useCallback(() => {
    setHasFailed(false);
    setIsSourceVisible(false);
    setReloadCount((count) => count + 1);
  }, []);

  const handleEditWithAi = useCallback(async () => {
    try {
      const result = await agents.refetch();
      const available = result.data?.items ?? agents.agents;
      const targetAgent = available.find((agent) => agent.mode === 'standard') ?? available[0];
      if (!targetAgent) {
        toast.show({ label: t('miniApps.runner.noAgentAvailable'), variant: 'danger' });
        router.push('/agents');
        return;
      }
      const prompt = t('miniApps.runner.editWithAiPrompt', {
        appId: detail.app.id,
        name: detail.app.name,
        version: detail.app.currentVersion,
      });
      const composerHandoff = createChatComposerHandoff(
        await prepareMiniAppEdit(detail, prompt, files),
      );
      const href = chatHref({ agentId: targetAgent.id, composerHandoff, kind: 'draft' });
      if (router.canDismiss()) router.dismissTo(href);
      else router.replace(href);
    } catch {
      toast.show({ label: t('miniApps.toast.actionFailed'), variant: 'danger' });
    }
  }, [agents, detail, files, router, t, toast]);

  const handleTogglePin = useCallback(() => {
    void actions
      .setPinned(detail.app.id, !detail.app.pinnedToMore)
      .then((updated) => {
        toast.show({
          label: t(updated.pinnedToMore ? 'miniApps.toast.pinned' : 'miniApps.toast.unpinned'),
          variant: 'success',
        });
      })
      .catch(() => {
        toast.show({ label: t('miniApps.toast.actionFailed'), variant: 'danger' });
      });
  }, [actions, detail.app.id, detail.app.pinnedToMore, t, toast]);

  const handleExport = useCallback(() => {
    void shareTextFile(async () => {
      const exported = await actions.exportArchive(detail.app.id, { includeData: true });
      return {
        filename: exported.filename,
        mediaType: 'application/json',
        text: exported.content,
      };
    }).catch((error: unknown) => {
      toast.show({
        label: miniAppErrorMessage(t, error, t('miniApps.toast.exportFailed')),
        variant: 'danger',
      });
    });
  }, [actions, detail.app.id, t, toast]);

  const handleDelete = useCallback(() => {
    alert.confirm({
      title: t('miniApps.delete.title'),
      description: t('miniApps.delete.description', { name: detail.app.name }),
      confirmLabel: t('common.delete'),
      role: 'destructive',
      onConfirm: () => {
        void actions
          .delete(detail.app.id)
          .then(() => {
            toast.show({ label: t('miniApps.delete.deletedToast'), variant: 'success' });
            router.back();
          })
          .catch(() => {
            toast.show({ label: t('miniApps.toast.actionFailed'), variant: 'danger' });
          });
      },
    });
  }, [actions, alert, detail.app.id, detail.app.name, router, t, toast]);

  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      {
        accessibilityLabel: t('miniApps.runner.editWithAi'),
        icon: SparklesIcon,
        key: 'mini-app-edit-ai',
        onPress: () => void handleEditWithAi(),
        testID: 'mini-app-edit-with-ai',
        type: 'icon',
      },
      {
        accessibilityLabel: t('common.more'),
        icon: EllipsisIcon,
        items: [
          {
            id: 'history',
            label: t('miniApps.history.title'),
            onPress: () => setHistoryOpen(true),
          },
          {
            id: 'toggle-source',
            label: t(isSourceVisible ? 'fileViewer.showPage' : 'fileViewer.showSource'),
            onPress: () => {
              setIsSourceVisible((current) => !current);
              setHasFailed(false);
            },
          },
          {
            id: 'edit-details',
            label: t('miniApps.actions.editDetails'),
            onPress: () => setEditOpen(true),
          },
          {
            id: 'pin',
            label: t(
              detail.app.pinnedToMore
                ? 'miniApps.actions.unpinFromMore'
                : 'miniApps.actions.pinToMore',
            ),
            onPress: handleTogglePin,
          },
          {
            id: 'export',
            label: t('miniApps.actions.exportArchive'),
            onPress: handleExport,
          },
          {
            id: 'reload',
            label: t('miniApps.runner.reload'),
            onPress: handleReload,
          },
          {
            id: 'delete',
            label: t('common.delete'),
            destructive: true,
            onPress: handleDelete,
          },
        ],
        key: 'mini-app-more',
        nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
        testID: 'mini-app-more-menu',
        type: 'menu',
      },
    ],
    [
      detail.app.pinnedToMore,
      handleDelete,
      handleEditWithAi,
      handleExport,
      handleReload,
      handleTogglePin,
      isSourceVisible,
      t,
    ],
  );

  return (
    <>
      <RouteHeader rightActions={rightActions} title={detail.app.name} />
      <PageContainer clip flex gutter="none" safeArea="bottom" surface="background">
        {isSourceVisible ? (
          <DocumentReader text={detail.html} variant="source" />
        ) : hasFailed ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error
              description={t('miniApps.runner.renderFailedDescription')}
              primaryAction={{
                children: t('common.retry'),
                onPress: handleReload,
              }}
              secondaryAction={{
                children: t('miniApps.history.title'),
                onPress: () => setHistoryOpen(true),
              }}
              title={t('miniApps.runner.renderFailedTitle')}
            />
          </StateRegion>
        ) : (
          <MiniAppWebView
            key={JSON.stringify([
              detail.app.id,
              detail.app.currentVersion,
              detail.app.name,
              reloadCount,
            ])}
            detail={detail}
            onFailure={() => setHasFailed(true)}
          />
        )}
      </PageContainer>

      <MiniAppHistorySheet
        appId={detail.app.id}
        currentVersion={detail.app.currentVersion}
        onClose={() => setHistoryOpen(false)}
        open={historyOpen}
        versions={detail.versions}
      />
      <MiniAppEditSheet app={editOpen ? detail.app : null} onClose={() => setEditOpen(false)} />
    </>
  );
}

/** Full-screen offline sandboxed Mini App runner route (`/mini-apps/[appId]`). */
export function MiniAppRunnerScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ appId?: string | string[] }>();
  const appId = getSingleRouteParam(params.appId);
  const detailQuery = useMiniAppDetail(appId);

  if (detailQuery.isPending) {
    return (
      <>
        <RouteHeader title={t('miniApps.title')} />
        <PageContainer flex gutter="none" surface="background">
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('miniApps.runner.loading')} />
          </StateRegion>
        </PageContainer>
      </>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <>
        <RouteHeader title={t('miniApps.title')} />
        <PageContainer flex gutter="none" surface="background">
          <StateRegion placement="center" spacing="panel">
            {detailQuery.isError ? (
              <ContentState.Error
                title={miniAppErrorMessage(t, detailQuery.error, t('miniApps.loadFailed'))}
                primaryAction={{
                  children: t('common.retry'),
                  onPress: () => void detailQuery.refetch(),
                }}
              />
            ) : (
              <ContentState.Empty
                description={t('miniApps.runner.notFoundDescription')}
                primaryAction={{
                  children: t('common.back'),
                  onPress: () => router.back(),
                }}
                title={t('miniApps.runner.notFoundTitle')}
              />
            )}
          </StateRegion>
        </PageContainer>
      </>
    );
  }

  return <MiniAppRunnerBody detail={detailQuery.data} />;
}
