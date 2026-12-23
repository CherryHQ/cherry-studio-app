import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  Button,
  ContentState,
  FloatingWebBanner,
  FloatingWebChrome,
  type MenuItem,
  RecoveryNotice,
  SurfaceStatusBar,
  WebSurface,
  useToast,
} from '@cherrystudio/ui/components';
import { Inline, PageContainer, StateRegion, useLandscapeViewport } from '@cherrystudio/ui/layout';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useQuery as useTanStackQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useRouteHeaderLeadingAction } from '@/frontend/appShell/header';
import { chatHref, createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { useApiClient, useBackendModule } from '@/frontend/data';
import { useMarkMiniAppOpened, useMiniApp, useMiniAppBridge } from '@/frontend/hooks/miniApps';
import { useClipboard } from '@/frontend/hooks/useClipboard';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import {
  getMiniAppBaseUrl,
  isAllowedMiniAppNavigation,
  resolveLocalizedText,
} from '@/shared/miniApp';

import { MiniAppDetailSheet } from './MiniAppDetailSheet';

const ORIGIN_WHITELIST = ['*'];
const FLOATING_BAR_TOP_GAP = 8;
const FLOATING_BAR_CLEARANCE = 56;

export function MiniAppRunnerScreen({ docked = false }: { docked?: boolean } = {}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const colorScheme = useProductColorScheme();
  const viewport = useLandscapeViewport();
  const router = useRouter();
  const copyToClipboard = useClipboard();
  const { toast } = useToast();
  const api = useApiClient();
  const miniApps = useBackendModule('miniApps');
  const leadingAction = useRouteHeaderLeadingAction();
  const dockClearance = useRootNavigationDockClearance();
  const params = useLocalSearchParams<{ appId?: string | string[] }>();
  const appId = getSingleRouteParam(params.appId);

  const isCompactLandscape = !docked && viewport.isCompactLandscape;
  const { insets, leftOffset, rightOffset } = viewport;
  const floatingTop = isCompactLandscape
    ? Math.max(8, insets.top + 8)
    : insets.top + FLOATING_BAR_TOP_GAP;
  const topInset = isCompactLandscape
    ? Math.max(8, insets.top)
    : insets.top + FLOATING_BAR_CLEARANCE;

  const appQuery = useMiniApp(appId);
  const app = appQuery.data ?? null;
  const [detailOpen, setDetailOpen] = useState(false);

  const bridge = useMiniAppBridge({
    appId: appId ?? '',
    colorScheme,
    locale,
    topInset,
    dockInset: docked ? dockClearance : 0,
  });

  useMarkMiniAppOpened(app?.id);

  const documentQuery = useTanStackQuery({
    queryKey: ['mini-apps-runtime', appId, app?.runtimeKey, bridge.generation],
    queryFn: () => miniApps.loadRuntimeDocument(appId!, { colorScheme, locale }),
    enabled: Boolean(appId && app),
    networkMode: 'always',
    gcTime: 0,
  });

  // Isolate by installation. Android's incognito mode clears cookies for the entire process.
  const appBaseUrl = documentQuery.data && getMiniAppBaseUrl(documentQuery.data.runtimeKey);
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

  const handleEditWithAi = useCallback(async () => {
    if (!appId) return;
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
            draft: t('miniApps.runner.editPrompt', {
              name: title,
              appId,
            }),
          }),
        }),
      );
    } catch {
      toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
    }
  }, [api, appId, router, t, title, toast]);

  const menuItems = useMemo<MenuItem[]>(
    () => [
      {
        id: 'reload',
        label: t('miniApps.runner.reload'),
        onPress: bridge.reload,
      },
      ...(app
        ? [
            {
              id: 'manage',
              label: t('miniApps.detail.manage'),
              onPress: () => setDetailOpen(true),
            },
          ]
        : []),
    ],
    [app, bridge.reload, t],
  );

  const leadingIconAction = leadingAction?.type === 'icon' ? leadingAction : undefined;

  const floatingChrome = (
    <FloatingWebChrome
      compact={isCompactLandscape}
      fallbackAction={{
        accessibilityLabel: t('miniApps.runner.reload'),
        icon: RefreshCwIcon,
        onPress: bridge.reload,
        testID: 'miniapp-runner-reload',
      }}
      leadingAction={
        leadingIconAction
          ? {
              accessibilityLabel: leadingIconAction.accessibilityLabel,
              icon: leadingIconAction.icon,
              onPress: leadingIconAction.onPress,
              testID: leadingIconAction.testID,
            }
          : undefined
      }
      leftOffset={leftOffset}
      menuItems={app ? menuItems : undefined}
      menuLabel={t('miniApps.detail.manage')}
      menuTestID="miniapp-runner-more"
      primaryAction={
        app
          ? {
              accessibilityLabel: t('miniApps.runner.editWithAi'),
              icon: SparklesIcon,
              onPress: () => void handleEditWithAi(),
              testID: 'miniapp-runner-edit-ai',
            }
          : undefined
      }
      rightOffset={rightOffset}
      testID="miniapp-runner-floating-chrome"
      topOffset={floatingTop}
    />
  );

  if (!appId) {
    return (
      <>
        <SurfaceStatusBar hidden={isCompactLandscape} />
        <PageContainer flex gutter="none" surface="background">
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error title={t('miniApps.error.notFound')} />
          </StateRegion>
          {floatingChrome}
        </PageContainer>
      </>
    );
  }

  return (
    <>
      <SurfaceStatusBar hidden={isCompactLandscape} />
      <PageContainer flex gutter="none" surface="background">
        {appQuery.isPending ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('miniApps.runner.loading')} />
          </StateRegion>
        ) : !app ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Error title={t('miniApps.error.notFound')} />
          </StateRegion>
        ) : documentQuery.isPending ? (
          <StateRegion placement="center" spacing="panel">
            <ContentState.Loading title={t('miniApps.runner.loading')} />
          </StateRegion>
        ) : documentQuery.isError || !documentQuery.data || !appBaseUrl ? (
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
          <PageContainer flex gutter="none">
            <WebSurface
              key={`${documentQuery.data.runtimeKey}:${bridge.generation}`}
              ref={bridge.webViewRef}
              allowFileAccess={false}
              allowFileAccessFromFileURLs={false}
              allowUniversalAccessFromFileURLs={false}
              cacheEnabled={false}
              contentMode="mobile"
              incognito={Platform.OS === 'ios'}
              injectedJavaScriptBeforeContentLoaded={bridge.injectedBeforeContentLoaded}
              javaScriptCanOpenWindowsAutomatically={false}
              onContentProcessDidTerminate={bridge.reload}
              onMessage={(event) => bridge.handleMessage(event, documentQuery.data!)}
              onRenderProcessGone={bridge.reload}
              onShouldStartLoadWithRequest={({ url }) =>
                isAllowedMiniAppNavigation(url, appBaseUrl)
              }
              originWhitelist={ORIGIN_WHITELIST}
              saveFormDataDisabled
              sharedCookiesEnabled={false}
              source={{
                baseUrl: appBaseUrl,
                html: documentQuery.data.html,
              }}
              thirdPartyCookiesEnabled={false}
            />
          </PageContainer>
        )}

        {bridge.runtimeError ? (
          <FloatingWebBanner
            leftOffset={leftOffset}
            rightOffset={rightOffset}
            topOffset={isCompactLandscape ? floatingTop + 48 : topInset}
          >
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
                      void copyToClipboard(text, {
                        success: t('miniApps.runner.copied'),
                        failure: t('fileViewer.copyFailed'),
                      });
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
          </FloatingWebBanner>
        ) : null}

        {floatingChrome}
      </PageContainer>

      <MiniAppDetailSheet
        app={app}
        onClose={() => setDetailOpen(false)}
        onUninstalled={() => (docked ? router.navigate('/') : router.back())}
        open={detailOpen}
      />
    </>
  );
}
