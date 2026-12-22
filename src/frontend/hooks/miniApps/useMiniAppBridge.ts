import { useToast } from '@cherrystudio/ui/components';
import * as Clipboard from 'expo-clipboard';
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
  const [generation, setGeneration] = useState(1);
  const generationRef = useRef(generation);
  const visibleRef = useRef(AppState.currentState === 'active');
  const [runtimeError, setRuntimeError] = useState<MiniAppRuntimeError | null>(null);

  useEffect(() => {
    generationRef.current = generation;
  }, [generation]);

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

  // Mobile single-foreground lifecycle: backgrounding or leaving aborts in-flight AI/network calls.
  useEffect(() => {
    visibleRef.current = AppState.currentState === 'active';
    const sub = AppState.addEventListener('change', (state) => {
      const nextVisible = state === 'active';
      if (nextVisible === visibleRef.current) return;
      visibleRef.current = nextVisible;
      sendToWebView({
        type: 'cherry:event',
        generation: generationRef.current,
        event: 'app.visibilityChange',
        payload: { visible: nextVisible },
      });
      if (!nextVisible) {
        miniApps.cancelAppCalls(appId);
      }
    });
    return () => {
      sub.remove();
      visibleRef.current = false;
      miniApps.cancelAppCalls(appId);
    };
  }, [appId, miniApps, sendToWebView]);

  const reload = useCallback(() => {
    miniApps.cancelAppCalls(appId);
    setRuntimeError(null);
    setReloadInsets({ top: topInset, dock: dockInset });
    setGeneration((current) => current + 1);
  }, [appId, dockInset, miniApps, topInset]);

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
        .invokeCapability(appId, message.method, message.params ?? {}, host)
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
