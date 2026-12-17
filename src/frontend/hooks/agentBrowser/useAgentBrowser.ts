import {
  assertDraftOnlyScript,
  type BrowserPlatform,
  resolveUserAgentPolicy,
} from '@cherrystudio/agent-browser';
import { type RefObject, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import type { WebView, WebViewMessageEvent } from 'react-native-webview';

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

/**
 * Registers a mounted persistent-cookie WebSurface with `Backend.agentBrowser`
 * and executes queued in-page adapter / Tier-3 readability / storage-clear scripts.
 */
export function useAgentBrowserBridge(
  ownerId: string,
  webViewRef: RefObject<WebView | null>,
  command: AgentBrowserBridgeCommand | null,
) {
  const agentBrowser = useBackendModule('agentBrowser');
  const injectedRequestIdRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => agentBrowser.registerBridge(ownerId), [agentBrowser, ownerId]);

  useEffect(() => {
    if (!command) {
      injectedRequestIdRef.current = null;
    }
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [command]);

  const handleLoadEnd = useCallback(() => {
    if (!command) return;
    if (injectedRequestIdRef.current === command.requestId) return;
    injectedRequestIdRef.current = command.requestId;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const run = () => {
      timerRef.current = null;
      webViewRef.current?.injectJavaScript(command.script);
    };
    if (command.waitAfterLoadMs > 0) {
      timerRef.current = setTimeout(run, command.waitAfterLoadMs);
    } else {
      run();
    }
  }, [command, webViewRef]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      agentBrowser.resolveBridgeMessage(event.nativeEvent.data);
    },
    [agentBrowser],
  );

  const handleError = useCallback(() => {
    if (!command) return;
    agentBrowser.failPendingCommand(
      command.requestId,
      'navigation_blocked',
      `Failed to load page: ${command.url}`,
    );
  }, [agentBrowser, command]);

  const resolvedUa = command
    ? resolveUserAgentPolicy(command.url, command.userAgentMode, resolveBrowserPlatform())
    : null;

  return {
    handleError,
    handleLoadEnd,
    handleMessage,
    resolvedUa,
  };
}

/**
 * Replays a statically validated draft-only fill script inside the visible User Preview & Takeover
 * WebView once the creator editor finishes loading, preserving pre-filled fields for human review.
 * Never clicks public Publish/Send.
 */
export function useTakeoverDraftReplay(
  webViewRef: RefObject<WebView | null>,
  takeover: AgentBrowserTakeoverRequest,
) {
  const replayedTakeoverIdRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    replayedTakeoverIdRef.current = null;
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [takeover.id]);

  return useCallback(() => {
    if (!takeover.draftFillScript) return;
    if (replayedTakeoverIdRef.current === takeover.id) return;
    replayedTakeoverIdRef.current = takeover.id;

    if (takeover.siteId) {
      assertDraftOnlyScript(takeover.siteId, takeover.draftFillScript);
    }

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const script = takeover.draftFillScript;
    const waitMs = takeover.draftFillWaitMs ?? 800;
    const inject = () => {
      timerRef.current = null;
      webViewRef.current?.injectJavaScript(script);
    };
    if (waitMs > 0) {
      timerRef.current = setTimeout(inject, waitMs);
    } else {
      inject();
    }
  }, [
    takeover.draftFillScript,
    takeover.draftFillWaitMs,
    takeover.id,
    takeover.siteId,
    webViewRef,
  ]);
}
