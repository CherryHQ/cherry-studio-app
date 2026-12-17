import { resolveUserAgentPolicy, type DraftWarningCode } from '@cherrystudio/agent-browser';
import ExternalLinkIcon from '@cherrystudio/app-icons/icons/external-link';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import {
  Badge,
  BottomSheet,
  type BottomSheetSize,
  Button,
  NoticeLine,
  Typography,
  WebSurface,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { ContentStack, Inline, PageContainer } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WebView } from 'react-native-webview';

import { useBackendModule } from '@/frontend/data';
import {
  resolveBrowserPlatform,
  useAgentBrowserBridge,
  useAgentBrowserState,
  useTakeoverDraftReplay,
} from '@/frontend/hooks/agentBrowser';
import type { AgentBrowserTakeoverRequest } from '@/shared/contracts/agentBrowser';

const DRAFT_WARNING_KEYS = {
  title_missing: 'browser.takeover.warning.title',
  body_missing: 'browser.takeover.warning.body',
  tags_missing: 'browser.takeover.warning.tags',
  attach_media: 'browser.takeover.warning.media',
  fill_failed: 'browser.takeover.warning.failed',
} as const satisfies Record<DraftWarningCode, string>;

function TakeoverOverlaySheet({ takeover }: { takeover: AgentBrowserTakeoverRequest }) {
  const { t } = useTranslation();
  const [size, setSize] = useState<BottomSheetSize>('large');
  const agentBrowser = useBackendModule('agentBrowser');
  const previewWebViewRef = useRef<WebView>(null);
  const platform = resolveBrowserPlatform();
  const uaPolicy = useMemo(
    () =>
      resolveUserAgentPolicy(
        takeover.url,
        takeover.reason === 'publish_confirmation' ? 'desktop' : 'auto',
        platform,
      ),
    [platform, takeover.reason, takeover.url],
  );
  const previewSource = useMemo(() => ({ uri: takeover.url }), [takeover.url]);
  const { navigation, handleMessage, warnings, pageUrl } = useTakeoverDraftReplay(
    previewWebViewRef,
    takeover,
  );

  const isPublishGate = takeover.reason === 'publish_confirmation';
  const titleKey = isPublishGate
    ? 'browser.takeover.publishTitle'
    : takeover.reason === 'captcha_required'
      ? 'browser.takeover.captchaTitle'
      : takeover.reason === 'risk_control_blocked'
        ? 'browser.takeover.riskTitle'
        : 'browser.takeover.loginTitle';

  const noticeText = isPublishGate
    ? t('browser.takeover.publishSafetyNotice')
    : takeover.reason === 'captcha_required'
      ? t('browser.takeover.captchaNotice')
      : takeover.reason === 'risk_control_blocked'
        ? t('browser.takeover.riskNotice')
        : t('browser.takeover.loginNotice');

  const handleComplete = useCallback(() => {
    triggerHaptic('selection');
    agentBrowser.resolveTakeover(takeover.id, 'completed');
  }, [agentBrowser, takeover.id]);

  const handleCancel = useCallback(() => {
    triggerHaptic('selection');
    agentBrowser.resolveTakeover(takeover.id, 'cancelled');
  }, [agentBrowser, takeover.id]);

  const handleOpenFullBrowser = useCallback(() => {
    triggerHaptic('light');
    setSize('full');
  }, []);

  return (
    <BottomSheet
      open={!takeover.minimized}
      size={size}
      onSizeChange={setSize}
      sizes={['large', 'full']}
      title={t(titleKey)}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={() => agentBrowser.setTakeoverMinimized(takeover.id, true)}
      testID="agent-browser-takeover-sheet"
      footer={
        <PageContainer gutter="default">
          <Inline gap="compact" justify="between" wrap>
            {size !== 'full' ? (
              <Button
                size="sm"
                variant="secondary"
                icon={<ExternalLinkIcon />}
                onPress={handleOpenFullBrowser}
                testID="agent-browser-takeover-open-full"
              >
                {t('browser.takeover.openFullBrowser')}
              </Button>
            ) : null}
            <Inline gap="compact">
              <Button
                size="sm"
                variant="secondary"
                onPress={handleCancel}
                testID="agent-browser-takeover-cancel"
              >
                {t('common.cancel')}
              </Button>
              <Button size="sm" onPress={handleComplete} testID="agent-browser-takeover-complete">
                {isPublishGate
                  ? t('browser.takeover.publishDone')
                  : t('browser.takeover.loginDone')}
              </Button>
            </Inline>
          </Inline>
        </PageContainer>
      }
    >
      <ContentStack gap="compact" size="viewport">
        <PageContainer gutter="default">
          <ContentStack gap="tight">
            <Inline gap="compact" wrap>
              {isPublishGate ? (
                <Badge
                  accessible
                  icon={ShieldIcon}
                  label={
                    uaPolicy.effectiveKind === 'desktop'
                      ? t('browser.ua.desktopBadge')
                      : t('browser.ua.mobileBadge')
                  }
                  tone="warning"
                />
              ) : (
                <Badge
                  accessible
                  label={
                    uaPolicy.effectiveKind === 'desktop'
                      ? t('browser.ua.desktopBadge')
                      : t('browser.ua.mobileBadge')
                  }
                  tone="neutral"
                />
              )}
              <Typography.Caption fit="remaining" numberOfLines={1} tone="subtle">
                {pageUrl ?? takeover.url}
              </Typography.Caption>
            </Inline>
            <NoticeLine tone={isPublishGate ? 'warning' : 'info'} text={noticeText} />
            {warnings.map((warning) => (
              <NoticeLine key={warning} tone="warning" text={t(DRAFT_WARNING_KEYS[warning])} />
            ))}
          </ContentStack>
        </PageContainer>

        <ContentStack size="viewport">
          <WebSurface
            {...navigation}
            ref={previewWebViewRef}
            surface="page"
            contentMode={uaPolicy.effectiveKind === 'desktop' ? 'desktop' : 'mobile'}
            domStorageEnabled
            incognito={false}
            javaScriptEnabled
            onMessage={isPublishGate ? handleMessage : undefined}
            sharedCookiesEnabled
            source={previewSource}
            thirdPartyCookiesEnabled
            userAgent={uaPolicy.userAgent}
          />
        </ContentStack>
      </ContentStack>
    </BottomSheet>
  );
}

/**
 * Background persistent-cookie WebView runner mounted BEFORE `<RootStack />` (alongside
 * `<MermaidRendererHost />`) so opaque screens always cover the offscreen `WebSurface.Renderer`.
 */
export function AgentBrowserRunnerHost() {
  const state = useAgentBrowserState();
  const hiddenWebViewRef = useRef<WebView>(null);
  const { navigation, handleError, handleMessage, resolvedUa } = useAgentBrowserBridge(
    'app-shell-host',
    hiddenWebViewRef,
    state.pendingCommand,
  );
  const commandUrl = state.pendingCommand?.url;
  const runnerSource = useMemo(() => (commandUrl ? { uri: commandUrl } : undefined), [commandUrl]);

  if (!state.pendingCommand || !resolvedUa || !runnerSource) return null;

  return (
    <WebSurface.Renderer
      {...navigation}
      key={state.pendingCommand.requestId}
      ref={hiddenWebViewRef}
      contentMode={resolvedUa.effectiveKind === 'desktop' ? 'desktop' : 'mobile'}
      domStorageEnabled
      incognito={false}
      javaScriptEnabled
      onHttpError={handleError}
      onMessage={handleMessage}
      sharedCookiesEnabled
      source={runnerSource}
      thirdPartyCookiesEnabled
      userAgent={resolvedUa.userAgent}
    />
  );
}

/**
 * App-wide mandatory User Preview & Takeover sheet presenter mounted inside `PostSplashOverlays`
 * above `<RootStack />`.
 */
export function AgentBrowserTakeoverHost() {
  const state = useAgentBrowserState();
  return state.activeTakeover ? (
    <TakeoverOverlaySheet key={state.activeTakeover.id} takeover={state.activeTakeover} />
  ) : null;
}
