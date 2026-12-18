import {
  buildDraftReplayScript,
  DRAFT_WARNING_CODES,
  isDraftEditorUrl,
  parseBridgeMessage,
  resolveUserAgentPolicy,
  type BrowserPlatform,
  type DraftWarningCode,
} from '@cherrystudio/agent-browser';
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Platform } from 'react-native';
import type { WebView, WebViewMessageEvent, WebViewProps } from 'react-native-webview';

import { useBackendModule } from '@/frontend/data';
import type {
  AgentBrowserBridgeCommand,
  AgentBrowserStateSnapshot,
  AgentBrowserTakeoverRequest,
} from '@/shared/contracts/agentBrowser';

export function resolveBrowserPlatform(): BrowserPlatform {
  if (Platform.OS === 'android') return 'android';
  if (Platform.OS === 'web') return 'web';
  return 'ios';
}

export function useAgentBrowserState(): AgentBrowserStateSnapshot {
  const agentBrowser = useBackendModule('agentBrowser');
  return useSyncExternalStore(agentBrowser.subscribe, agentBrowser.getSnapshot);
}

// Route every scheme through our policy. A whitelist miss makes react-native-webview call Linking.openURL.
const ORIGIN_WHITELIST = ['*'];

function usePageInjection(
  webViewRef: RefObject<WebView | null>,
  request: AgentBrowserBridgeCommand | AgentBrowserTakeoverRequest | null,
) {
  const agentBrowser = useBackendModule('agentBrowser');
  const command = request && 'requestId' in request ? request : null;
  const takeover = request && 'id' in request ? request : null;
  const [loaded, setLoaded] = useState<{ id: string; url: string } | null>(null);
  const loadedUrl = useRef<string | null>(null);
  const injected = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = command?.requestId ?? takeover?.id;

  const cancel = useCallback(() => {
    loadedUrl.current = null;
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const allowed = useCallback(
    (url: string) =>
      agentBrowser.isNavigationAllowed(url, command?.siteId) &&
      (command?.kind !== 'clear_storage' || new URL(url).origin === new URL(command.url).origin),
    [agentBrowser, command],
  );

  const handleError = useCallback(() => {
    if (command && agentBrowser.getSnapshot().pendingCommand !== command) return;
    cancel();
    webViewRef.current?.stopLoading();
    if (!command) return;
    agentBrowser.failPendingCommand(
      command.requestId,
      'navigation_blocked',
      'Browser navigation failed or was blocked.',
    );
  }, [agentBrowser, cancel, command, webViewRef]);

  useEffect(() => cancel, [cancel, id]);

  useEffect(() => {
    if (!id || loaded?.id !== id || injected.current === id || takeover?.minimized) return;
    const url = loaded.url;
    if (!allowed(url) || loadedUrl.current !== url) return;
    const script =
      command?.script ??
      (takeover?.draftFillScript && takeover.siteId && isDraftEditorUrl(url, takeover.url)
        ? buildDraftReplayScript(takeover.siteId, takeover.draftFillScript, takeover.id)
        : undefined);
    if (!script) return;
    timer.current = setTimeout(
      () => {
        timer.current = null;
        const state = agentBrowser.getSnapshot();
        if (command ? state.pendingCommand !== command : state.activeTakeover !== takeover) return;
        if (!webViewRef.current || loadedUrl.current !== url || !allowed(url)) return;
        if (takeover && !isDraftEditorUrl(url, takeover.url)) return;
        injected.current = id;
        webViewRef.current.injectJavaScript(
          `if (location.href === ${JSON.stringify(new URL(url).href)}) { ${script} } true;`,
        );
      },
      command?.waitAfterLoadMs ?? takeover?.draftFillWaitMs ?? 800,
    );
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [agentBrowser, allowed, command, id, loaded, takeover, webViewRef]);

  const navigation = {
    originWhitelist: ORIGIN_WHITELIST,
    javaScriptCanOpenWindowsAutomatically: false,
    onOpenWindow: () => {},
    onShouldStartLoadWithRequest: ({ url, isTopFrame }) => {
      if (isTopFrame === false) return allowed(url);
      cancel();
      if (allowed(url)) return true;
      handleError();
      return false;
    },
    onLoadStart: ({ nativeEvent }) => {
      cancel();
      if (!allowed(nativeEvent.url)) handleError();
    },
    onNavigationStateChange: ({ url }) => {
      if (loadedUrl.current !== url) cancel();
      if (!allowed(url)) handleError();
    },
    onLoad: ({ nativeEvent: { url } }) => {
      if (!allowed(url)) return handleError();
      if (!id) return;
      loadedUrl.current = url;
      setLoaded({ id, url });
    },
    onError: handleError,
  } satisfies WebViewProps;

  return {
    navigation,
    injected,
    handleError,
    allowed,
    pageUrl: loaded?.id === id ? loaded?.url : undefined,
  };
}

/** Runs adapter reads, general extraction and storage clearing in the background. */
export function useAgentBrowserBridge(
  ownerId: string,
  webViewRef: RefObject<WebView | null>,
  command: AgentBrowserBridgeCommand | null,
) {
  const agentBrowser = useBackendModule('agentBrowser');
  const { navigation, injected, handleError, allowed } = usePageInjection(webViewRef, command);
  useEffect(() => agentBrowser.registerBridge(ownerId), [agentBrowser, ownerId]);

  const handleMessage = (event: WebViewMessageEvent) => {
    if (!command || injected.current !== command.requestId) return;
    if (!allowed(event.nativeEvent.url)) return handleError();
    agentBrowser.resolveBridgeMessage(event.nativeEvent.data);
  };

  const resolvedUa = command
    ? resolveUserAgentPolicy(command.url, command.userAgentMode, resolveBrowserPlatform())
    : null;

  return { navigation, handleError, handleMessage, resolvedUa };
}

/** The takeover component is keyed by session so expanding or minimizing never repeats a fill. */
export function useTakeoverDraftReplay(
  webViewRef: RefObject<WebView | null>,
  takeover: AgentBrowserTakeoverRequest,
) {
  const { navigation, injected, pageUrl } = usePageInjection(webViewRef, takeover);
  const [warnings, setWarnings] = useState<DraftWarningCode[]>([]);
  const handleMessage = (event: WebViewMessageEvent) => {
    if (!takeover.draftFillScript || injected.current !== takeover.id) return;
    const response = parseBridgeMessage(event.nativeEvent.data);
    if (response?.type !== 'eval_result' || response.requestId !== takeover.id) return;
    const data = response.data;
    if (
      !response.ok ||
      !isDraftEditorUrl(event.nativeEvent.url, takeover.url) ||
      !isDraftEditorUrl(response.finalUrl, takeover.url) ||
      !data ||
      typeof data !== 'object' ||
      !('warnings' in data) ||
      !Array.isArray(data.warnings)
    ) {
      setWarnings(['fill_failed']);
      return;
    }
    const codes = data.warnings;
    setWarnings(DRAFT_WARNING_CODES.filter((code) => codes.includes(code)));
  };
  return { navigation, handleMessage, warnings, pageUrl };
}
