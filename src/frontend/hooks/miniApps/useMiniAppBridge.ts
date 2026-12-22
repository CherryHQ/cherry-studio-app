import { useToast } from '@cherrystudio/ui/components';
import * as Clipboard from 'expo-clipboard';
import { useIsFocused } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';
import type { WebView, WebViewMessageEvent } from 'react-native-webview';

import { useBackendModule } from '@/frontend/data';
import type { MiniAppHostCallbacks } from '@/shared/contracts/miniApp';
import {
  buildMiniAppBridgeScript,
  buildMiniAppReceiveScript,
  toMiniAppBridgeError,
  type MiniAppBridgeIncomingMessage,
  type MiniAppBridgeOutgoingMessage,
} from '@/shared/miniApp';
import { safeParseJson } from '@/shared/utils/safeParseJson';

export type MiniAppRuntimeError = {
  message: string;
  stack?: string;
};

export function useMiniAppBridge({
  appId,
  colorScheme,
  locale,
  topInset = 0,
  dockInset = 0,
}: {
  appId: string;
  colorScheme: 'light' | 'dark';
  locale: string;
  topInset?: number;
  dockInset?: number;
}) {
  const miniApps = useBackendModule('miniApps');
  const { toast } = useToast();
  const { t } = useTranslation();

  const webViewRef = useRef<WebView>(null);
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [generation, setGeneration] = useState(1);
  const generationRef = useRef(generation);
  const sessionControllerRef = useRef<AbortController>(new AbortController());
  const isVisible = appActive && isFocused;
  const visibleRef = useRef(isVisible);
  const [runtimeError, setRuntimeError] = useState<MiniAppRuntimeError | null>(null);

  useEffect(() => {
    generationRef.current = generation;
  }, [generation]);

  const abortSessionCalls = useCallback(() => {
    sessionControllerRef.current.abort();
    sessionControllerRef.current = new AbortController();
  }, []);

  const sendToWebView = useCallback((message: MiniAppBridgeOutgoingMessage) => {
    if (message.generation !== generationRef.current) return;
    webViewRef.current?.injectJavaScript(buildMiniAppReceiveScript(message));
  }, []);

  // Push live theme changes without reloading the MiniApp.
  useEffect(() => {
    sendToWebView({
      type: 'cherry:event',
      generation: generationRef.current,
      event: 'app.themeChange',
      payload: { colorScheme },
    });
  }, [colorScheme, sendToWebView]);

  // Push live locale changes.
  useEffect(() => {
    sendToWebView({
      type: 'cherry:event',
      generation: generationRef.current,
      event: 'app.localeChange',
      payload: { locale },
    });
  }, [locale, sendToWebView]);

  // Push live top floating-capsule inset changes without reloading.
  useEffect(() => {
    sendToWebView({
      type: 'cherry:event',
      generation: generationRef.current,
      event: 'app.topInsetChange',
      payload: { topInset },
    });
  }, [sendToWebView, topInset]);

  // Push live bottom dock clearance changes without reloading.
  useEffect(() => {
    sendToWebView({
      type: 'cherry:event',
      generation: generationRef.current,
      event: 'app.dockInsetChange',
      payload: { dockInset },
    });
  }, [dockInset, sendToWebView]);

  // Track app foreground state separately so keep-alive tab blur and backgrounding both pause the session.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  // Session visibility lifecycle: losing focus or backgrounding aborts only this session's in-flight calls.
  useEffect(() => {
    const previous = visibleRef.current;
    visibleRef.current = isVisible;
    if (previous !== isVisible) {
      sendToWebView({
        type: 'cherry:event',
        generation: generationRef.current,
        event: 'app.visibilityChange',
        payload: { visible: isVisible },
      });
      if (!isVisible) {
        abortSessionCalls();
      }
    }
  }, [abortSessionCalls, isVisible, sendToWebView]);

  useEffect(() => {
    return () => {
      visibleRef.current = false;
      abortSessionCalls();
    };
  }, [abortSessionCalls, appId]);

  const reload = useCallback(() => {
    abortSessionCalls();
    setRuntimeError(null);
    setReloadInsets({ top: topInset, dock: dockInset });
    setGeneration((current) => current + 1);
  }, [abortSessionCalls, dockInset, topInset]);

  const clearRuntimeError = useCallback(() => {
    setRuntimeError(null);
  }, []);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const parsed = safeParseJson(event.nativeEvent.data);
      if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return;
      const message = parsed.value as MiniAppBridgeIncomingMessage;
      if (message.generation !== generationRef.current) return;
      const activeGeneration = message.generation;

      if (message.type === 'cherry:runtime-error') {
        setRuntimeError({
          message: message.message || t('miniApps.runner.runtimeError'),
          ...(message.stack ? { stack: message.stack } : {}),
        });
        return;
      }

      if (message.type === 'cherry:asset') {
        void miniApps
          .readPackageAsset(appId, message.path)
          .then((asset) => {
            sendToWebView({
              type: 'cherry:res',
              generation: activeGeneration,
              id: message.id,
              ok: true,
              result: asset,
            });
          })
          .catch((error: unknown) => {
            sendToWebView({
              type: 'cherry:res',
              generation: activeGeneration,
              id: message.id,
              ok: false,
              error: toMiniAppBridgeError(error),
            });
          });
        return;
      }

      if (message.type !== 'cherry:req') return;

      const host: MiniAppHostCallbacks = {
        isForegroundVisible: () => visibleRef.current && generationRef.current === activeGeneration,
        onAiChunk: (callId, chunk) => {
          sendToWebView({
            type: 'cherry:chunk',
            generation: activeGeneration,
            callId,
            chunk,
          });
        },
        readClipboard: () => Clipboard.getStringAsync(),
        writeClipboard: async (text) => {
          await Clipboard.setStringAsync(text);
        },
        showNotification: async ({ title, body }) => {
          toast.show({
            label: body ? `${title} — ${body}` : title,
            variant: 'default',
          });
        },
        exportFile: async ({ uri, suggestedName }) => {
          const available = await Sharing.isAvailableAsync();
          if (!available) return { saved: false };
          await Sharing.shareAsync(uri, { dialogTitle: suggestedName });
          return { saved: true };
        },
      };

      void miniApps
        .invokeCapability(
          appId,
          message.method,
          message.params ?? {},
          host,
          sessionControllerRef.current.signal,
        )
        .then((result) => {
          sendToWebView({
            type: 'cherry:res',
            generation: activeGeneration,
            id: message.id,
            ok: true,
            result,
          });
        })
        .catch((error: unknown) => {
          sendToWebView({
            type: 'cherry:res',
            generation: activeGeneration,
            id: message.id,
            ok: false,
            error: toMiniAppBridgeError(error),
          });
        });
    },
    [appId, miniApps, sendToWebView, t, toast],
  );

  const [reloadInsets, setReloadInsets] = useState(() => ({ top: topInset, dock: dockInset }));
  const injectedBeforeContentLoaded = useMemo(
    () =>
      buildMiniAppBridgeScript({
        generation,
        colorScheme,
        topInset: reloadInsets.top,
        dockInset: reloadInsets.dock,
      }),
    [colorScheme, generation, reloadInsets.dock, reloadInsets.top],
  );

  return {
    webViewRef,
    generation,
    injectedBeforeContentLoaded,
    handleMessage,
    reload,
    runtimeError,
    clearRuntimeError,
  };
}
