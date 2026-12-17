import { resolveUserAgentPolicy } from '@cherrystudio/agent-browser';
import ExternalLinkIcon from '@cherrystudio/app-icons/icons/external-link';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import {
  Badge,
  BottomSheet,
  Button,
  NoticeLine,
  Typography,
  WebSurface,
} from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { ContentStack, Inline, PageContainer } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { WebView } from 'react-native-webview';

import { useBackendModule } from '@/frontend/data';
import {
  resolveBrowserPlatform,
  useAgentBrowserBridge,
  useAgentBrowserState,
} from '@/frontend/hooks/agentBrowser';
import type { AgentBrowserTakeoverRequest } from '@/shared/contracts/agentBrowser';

const ORIGIN_WHITELIST = ['https://*', 'http://*'];

function TakeoverOverlaySheet({ takeover }: { takeover: AgentBrowserTakeoverRequest }) {
  const { t } = useTranslation();
  const router = useRouter();
  const agentBrowser = useBackendModule('agentBrowser');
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
    triggerHaptic('success');
    agentBrowser.resolveTakeover(takeover.id, 'completed');
  }, [agentBrowser, takeover.id]);

  const handleCancel = useCallback(() => {
    triggerHaptic('selection');
    agentBrowser.resolveTakeover(takeover.id, 'cancelled');
  }, [agentBrowser, takeover.id]);

  const handleOpenFullBrowser = useCallback(() => {
    triggerHaptic('light');
    agentBrowser.openTab(takeover.url, {
      uaMode: isPublishGate ? 'desktop' : 'auto',
      title: takeover.title,
      activate: true,
    });
    agentBrowser.resolveTakeover(takeover.id, 'completed');
    router.push('/browser');
  }, [agentBrowser, isPublishGate, router, takeover.id, takeover.title, takeover.url]);

  return (
    <BottomSheet
      open
      size="large"
      sizes={['large', 'full']}
      title={t(titleKey)}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={handleCancel}
      testID="agent-browser-takeover-sheet"
      footer={
        <PageContainer gutter="default">
          <Inline gap="compact" justify="between">
            <Button
              size="sm"
              variant="secondary"
              icon={<ExternalLinkIcon />}
              onPress={handleOpenFullBrowser}
              testID="agent-browser-takeover-open-full"
            >
              {t('browser.takeover.openFullBrowser')}
            </Button>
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
                {takeover.url}
              </Typography.Caption>
            </Inline>
            <NoticeLine tone={isPublishGate ? 'warning' : 'info'} text={noticeText} />
            {takeover.draftSummary?.warnings.map((warning) => (
              <NoticeLine key={warning} tone="warning" text={warning} />
            ))}
          </ContentStack>
        </PageContainer>

        <ContentStack size="viewport">
          <WebSurface
            surface="page"
            contentMode={uaPolicy.effectiveKind === 'desktop' ? 'desktop' : 'mobile'}
            domStorageEnabled
            incognito={false}
            javaScriptEnabled
            originWhitelist={ORIGIN_WHITELIST}
            sharedCookiesEnabled
            source={{ uri: takeover.url }}
            thirdPartyCookiesEnabled
            userAgent={uaPolicy.userAgent}
          />
        </ContentStack>
      </ContentStack>
    </BottomSheet>
  );
}

/**
 * App-wide persistent-cookie WebView bridge host and mandatory User Preview & Takeover presenter.
 * Keeps background Tier 2/3 adapter reads alive using the same WKWebView / Android WebView cookie
 * store as the interactive Agent Browser screen.
 */
export function AgentBrowserHost() {
  const state = useAgentBrowserState();
  const hiddenWebViewRef = useRef<WebView>(null);
  const { handleError, handleLoadEnd, handleMessage, resolvedUa } = useAgentBrowserBridge(
    'app-shell-host',
    hiddenWebViewRef,
    state.pendingCommand,
  );

  return (
    <>
      {state.pendingCommand && resolvedUa ? (
        <WebSurface.Renderer
          key={state.pendingCommand.requestId}
          ref={hiddenWebViewRef}
          contentMode={resolvedUa.effectiveKind === 'desktop' ? 'desktop' : 'mobile'}
          domStorageEnabled
          incognito={false}
          javaScriptEnabled
          onError={handleError}
          onHttpError={handleError}
          onLoadEnd={handleLoadEnd}
          onMessage={handleMessage}
          originWhitelist={ORIGIN_WHITELIST}
          sharedCookiesEnabled
          source={{ uri: state.pendingCommand.url }}
          thirdPartyCookiesEnabled
          userAgent={resolvedUa.userAgent}
        />
      ) : null}
      {state.activeTakeover ? <TakeoverOverlaySheet takeover={state.activeTakeover} /> : null}
    </>
  );
}
