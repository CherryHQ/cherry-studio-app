import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import HistoryIcon from '@cherrystudio/app-icons/icons/history';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { MINI_APP_SHELL_ORIGIN, miniAppNavigationAction } from '@cherrystudio/mini-apps';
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
import { useAgentsApi } from '@/frontend/hooks/agent';
import {
  useMiniAppActions,
  useMiniAppDetail,
  useMiniAppWebViewBridge,
} from '@/frontend/hooks/miniApps';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import type { MiniAppDetail } from '@/shared/contracts/miniApps';

import { MiniAppEditSheet } from './components/MiniAppEditSheet';
import { MiniAppHistorySheet } from './components/MiniAppHistorySheet';

// Route every navigation attempt through `miniAppNavigationAction` so external requests are blocked.
const ORIGIN_WHITELIST = ['*'];
const MAX_INLINE_EDIT_HTML_CHARS = 12_000;

function buildEditWithAiDraft(detail: MiniAppDetail, intro: string): string {
  const header = [
    intro,
    `Mini App: "${detail.app.name}" (id: ${detail.app.id}, version: v${detail.app.currentVersion})`,
    'Preserve offline standalone HTML compatibility and existing window.cherryApp.kv / window.cherryApp.tables data keys.',
  ].join('\n');
  if (detail.html.length <= MAX_INLINE_EDIT_HTML_CHARS) {
    return `${header}\n\n\`\`\`html\n${detail.html}\n\`\`\`\n\n`;
  }
  return `${header}\n\n`;
}

function MiniAppRunnerBody({ detail }: { detail: MiniAppDetail }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const actions = useMiniAppActions();
  const agents = useAgentsApi();

  const [historyOpen, setHistoryOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [isSourceVisible, setIsSourceVisible] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  const handleNotify = useCallback(
    (notice: { message: string; tone: 'default' | 'success' | 'danger' }) => {
      toast.show({
        label: notice.message,
        variant: notice.tone === 'default' ? 'default' : notice.tone,
      });
    },
    [toast],
  );

  const { handleMessage, webViewRef, wrappedHtml } = useMiniAppWebViewBridge({
    appId: detail.app.id,
    appName: detail.app.name,
    version: detail.app.currentVersion,
    html: detail.html,
    onNotify: handleNotify,
  });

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
      const composerHandoff = createChatComposerHandoff({
        attachments: [],
        draft: buildEditWithAiDraft(detail, t('miniApps.runner.editWithAiPrompt')),
      });
      const href = chatHref({ agentId: targetAgent.id, composerHandoff, kind: 'draft' });
      if (router.canDismiss()) router.dismissTo(href);
      else router.replace(href);
    } catch {
      toast.show({ label: t('miniApps.toast.actionFailed'), variant: 'danger' });
    }
  }, [agents, detail, router, t, toast]);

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
        label: error instanceof Error ? error.message : t('miniApps.toast.exportFailed'),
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
        accessibilityLabel: t('miniApps.history.title'),
        icon: HistoryIcon,
        key: 'mini-app-history',
        onPress: () => setHistoryOpen(true),
        testID: 'mini-app-history-button',
        type: 'icon',
      },
      {
        accessibilityLabel: t('common.more'),
        icon: EllipsisIcon,
        items: [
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
            id: 'edit-details',
            label: t('miniApps.actions.editDetails'),
            onPress: () => setEditOpen(true),
          },
          {
            id: 'reload',
            label: t('miniApps.runner.reload'),
            onPress: handleReload,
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
            id: 'export',
            label: t('miniApps.actions.exportArchive'),
            onPress: handleExport,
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
          <WebSurface
            key={`${detail.app.id}:${detail.app.currentVersion}:${reloadCount}`}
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
            onContentProcessDidTerminate={() => setHasFailed(true)}
            onError={() => setHasFailed(true)}
            onMessage={({ nativeEvent }) => void handleMessage(nativeEvent.data)}
            onOpenWindow={() => {}}
            onRenderProcessGone={() => setHasFailed(true)}
            onShouldStartLoadWithRequest={({ url, isTopFrame }) =>
              miniAppNavigationAction(url, isTopFrame) === 'allow'
            }
            originWhitelist={ORIGIN_WHITELIST}
            renderLoading={() => (
              <StateRegion placement="cover" spacing="panel">
                <ContentState.Loading title={t('miniApps.runner.loading')} />
              </StateRegion>
            )}
            setSupportMultipleWindows={false}
            sharedCookiesEnabled={false}
            source={{ baseUrl: MINI_APP_SHELL_ORIGIN, html: wrappedHtml }}
            startInLoadingState
            thirdPartyCookiesEnabled={false}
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

  if (!detailQuery.data) {
    return (
      <>
        <RouteHeader title={t('miniApps.title')} />
        <PageContainer flex gutter="none" surface="background">
          <StateRegion placement="center" spacing="panel">
            <ContentState.Empty
              description={t('miniApps.runner.notFoundDescription')}
              primaryAction={{
                children: t('common.back'),
                onPress: () => router.back(),
              }}
              title={t('miniApps.runner.notFoundTitle')}
            />
          </StateRegion>
        </PageContainer>
      </>
    );
  }

  return <MiniAppRunnerBody detail={detailQuery.data} />;
}
