import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import {
  Button,
  ContentState,
  RecoveryNotice,
  SurfaceStatusBar,
  WebSurface,
  useToast,
} from '@cherrystudio/ui/components';
import { Inline, PageContainer, StateRegion } from '@cherrystudio/ui/layout';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useQuery as useTanStackQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { chatHref, createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { useApiClient, useBackendModule } from '@/frontend/data';
import { useMiniApp } from '@/frontend/hooks/miniApps';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import { resolveLocalizedText } from '@/shared/miniApp';

import { useMiniAppBridge } from './hooks/useMiniAppBridge';
import { MiniAppDetailSheet } from './MiniAppDetailSheet';

const ORIGIN_WHITELIST = ['*'];
const MINI_APP_BASE_URL = 'https://miniapp.cherry.local/';

function isAllowedMiniAppNavigation(url: string): boolean {
  return url === 'about:blank' || url.startsWith(MINI_APP_BASE_URL) || url.startsWith('data:');
}

export function MiniAppRunnerScreen() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const colorScheme = useProductColorScheme();
  const router = useRouter();
  const { toast } = useToast();
  const api = useApiClient();
  const miniApps = useBackendModule('miniApps');
  const params = useLocalSearchParams<{ appId?: string | string[] }>();
  const appId = getSingleRouteParam(params.appId);

  const appQuery = useMiniApp(appId);
  const app = appQuery.data ?? null;
  const [detailOpen, setDetailOpen] = useState(false);

  const bridge = useMiniAppBridge({
    appId: appId ?? '',
    colorScheme,
    locale,
  });

  const documentQuery = useTanStackQuery({
    queryKey: ['mini-apps', 'runtime-document', appId, app?.updatedAt ?? 0, bridge.generation],
    queryFn: () => miniApps.loadRuntimeDocument(appId!, { colorScheme, locale }),
    enabled: Boolean(appId && app),
    networkMode: 'always',
    gcTime: 0,
  });

  const title = app
    ? resolveLocalizedText(app.manifest.name, locale) || app.id
    : t('miniApps.title');

  const handleAskAiToFix = async () => {
    if (!bridge.runtimeError) return;
    try {
      const response = await api.get('/agents', { query: { limit: 1 } });
      const agentId = response.items[0]?.id;
      if (!agentId) {
        router.push('/agents');
        return;
      }
      const details = [
        bridge.runtimeError.message,
        bridge.runtimeError.stack ? `\n${bridge.runtimeError.stack.slice(0, 800)}` : '',
      ].join('');
      router.push(
        chatHref({
          kind: 'draft',
          agentId,
          composerHandoff: createChatComposerHandoff({
            attachments: [],
            draft: t('miniApps.runner.fixErrorPrompt', {
              name: title,
              appId: appId ?? '',
              error: details,
            }),
          }),
        }),
      );
    } catch {
      toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
    }
  };

  const rightActions = useMemo(
    () => [
      {
        accessibilityLabel: t('miniApps.runner.reload'),
        icon: RefreshCwIcon,
        key: 'miniapp-reload',
        onPress: bridge.reload,
        testID: 'miniapp-runner-reload',
        type: 'icon' as const,
      },
      ...(app
        ? [
            {
              accessibilityLabel: t('miniApps.detail.manage'),
              icon: SlidersHorizontalIcon,
              key: 'miniapp-manage',
              onPress: () => setDetailOpen(true),
              testID: 'miniapp-runner-manage',
              type: 'icon' as const,
            },
          ]
        : []),
    ],
    [app, bridge.reload, t],
  );

  if (!appId) {
    return (
      <PageContainer flex gutter="none" surface="background">
        <RouteHeader title={t('miniApps.title')} />
        <StateRegion placement="center" spacing="panel">
          <ContentState.Error title={t('miniApps.error.notFound')} />
        </StateRegion>
      </PageContainer>
    );
  }

  return (
    <>
      <SurfaceStatusBar />
      <PageContainer flex gutter="none" surface="background">
        <RouteHeader rightActions={rightActions} title={title} />

        {bridge.runtimeError ? (
          <PageContainer gutter="page">
            <RecoveryNotice
              actions={
                <Inline gap="compact">
                  <Button onPress={() => void handleAskAiToFix()} size="sm">
                    {t('miniApps.runner.askAiToFix')}
                  </Button>
                  <Button
                    onPress={() => {
                      const text = [bridge.runtimeError?.message, bridge.runtimeError?.stack]
                        .filter(Boolean)
                        .join('\n');
                      void Clipboard.setStringAsync(text).then(() =>
                        toast.show({ label: t('miniApps.runner.copied'), variant: 'success' }),
                      );
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    {t('common.copy')}
                  </Button>
                  <Button onPress={bridge.clearRuntimeError} size="sm" variant="ghost">
                    {t('common.close')}
                  </Button>
                </Inline>
              }
              message={bridge.runtimeError.message}
              testID="miniapp-runtime-error-notice"
              tone="error"
              variant="card"
            />
          </PageContainer>
        ) : null}

        {appQuery.isPending || documentQuery.isPending ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('miniApps.runner.loading')} />
          </StateRegion>
        ) : !app ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error title={t('miniApps.error.notFound')} />
          </StateRegion>
        ) : documentQuery.isError || !documentQuery.data ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error
              primaryAction={{
                children: t('common.retry'),
                onPress: bridge.reload,
              }}
              title={t('miniApps.error.loadFailed')}
            />
          </StateRegion>
        ) : (
          <PageContainer flex gutter="none" safeArea="bottom">
            <WebSurface
              key={`${app.id}:${bridge.generation}`}
              ref={bridge.webViewRef}
              allowFileAccess={false}
              allowFileAccessFromFileURLs={false}
              allowUniversalAccessFromFileURLs={false}
              contentMode="mobile"
              incognito
              injectedJavaScriptBeforeContentLoaded={bridge.injectedBeforeContentLoaded}
              javaScriptCanOpenWindowsAutomatically={false}
              onContentProcessDidTerminate={bridge.reload}
              onMessage={bridge.handleMessage}
              onRenderProcessGone={bridge.reload}
              onShouldStartLoadWithRequest={({ url }) => isAllowedMiniAppNavigation(url)}
              originWhitelist={ORIGIN_WHITELIST}
              sharedCookiesEnabled={false}
              source={{
                baseUrl: MINI_APP_BASE_URL,
                html: documentQuery.data.html,
              }}
              thirdPartyCookiesEnabled={false}
            />
          </PageContainer>
        )}
      </PageContainer>

      <MiniAppDetailSheet
        app={app}
        onClose={() => setDetailOpen(false)}
        onUninstalled={() => router.back()}
        open={detailOpen}
      />
    </>
  );
}
