import { useToast, useAlert } from '@cherrystudio/ui/components';
import * as Clipboard from 'expo-clipboard';
import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import {
  launchCameraAsync,
  launchImageLibraryAsync,
  UIImagePickerPreferredAssetRepresentationMode,
} from 'expo-image-picker';
import { useIsFocused } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';
import type { WebView, WebViewMessageEvent } from 'react-native-webview';

import { formatMiniAppPermissionLabel } from '@/frontend/components/MiniApp/permissionLabels';
import { useBackendModule } from '@/frontend/data';
import { useCameraAccess } from '@/frontend/hooks/useCameraAccess';
import type { MiniAppHostCallbacks } from '@/shared/contracts/miniApp';
import { filenameExtension } from '@/shared/data/types/file';
import {
  MINI_APP_LIMITS,
  MiniAppError,
  buildMiniAppBridgeScript,
  buildMiniAppReceiveScript,
  getMiniAppBaseUrl,
  isMiniAppOrigin,
  toMiniAppBridgeError,
  type MiniAppRuntimeDocument,
  type MiniAppBridgeIncomingMessage,
  type MiniAppBridgeOutgoingMessage,
} from '@/shared/miniApp';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';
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
  const { alert } = useAlert();
  const cameraAccess = useCameraAccess();
  const picker = useRef<AbortController | null>(null);
  const routeController = useRef(new AbortController());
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

  const abortRouteCalls = useCallback(() => {
    routeController.current.abort();
    routeController.current = new AbortController();
    picker.current = null;
  }, []);

  const pickMedia = useCallback<NonNullable<MiniAppHostCallbacks['pickMedia']>>(
    async (method) => {
      if (picker.current) throw new MiniAppError('RateLimited', 'Picker already open.');
      const controller = routeController.current;
      picker.current = controller;
      try {
        if (method === 'media.takePhoto' && !(await cameraAccess()))
          throw new MiniAppError('PermissionDenied', 'Camera access denied.');
        controller.signal.throwIfAborted();
        const result =
          method === 'media.pickFile'
            ? await getDocumentAsync({ multiple: false, copyToCacheDirectory: true })
            : await (method === 'media.takePhoto' ? launchCameraAsync : launchImageLibraryAsync)({
                mediaTypes: ['images'],
                quality: 1,
                preferredAssetRepresentationMode:
                  UIImagePickerPreferredAssetRepresentationMode.Compatible,
              });
        if (result.canceled) return null;
        const asset = result.assets[0]!;
        controller.signal.throwIfAborted();
        const file = new File(asset.uri);
        if (file.size > MINI_APP_LIMITS.fileMaxSingleBytes)
          throw new MiniAppError('QuotaExceeded', 'Selection exceeds 10 MiB.');
        const bytes = await file.bytes();
        controller.signal.throwIfAborted();
        const imageType = imageMediaTypeFromHeader(bytes.subarray(0, 128));
        const extension = filenameExtension(file.name) ?? 'bin';
        return {
          bytes,
          extension,
          mediaType: imageType ?? asset.mimeType ?? 'application/octet-stream',
        };
      } finally {
        if (picker.current === controller) picker.current = null;
      }
    },
    [cameraAccess],
  );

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
    if (!isFocused) abortRouteCalls();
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
  }, [abortSessionCalls, isVisible, sendToWebView, isFocused, abortRouteCalls]);

  useEffect(() => {
    return () => {
      abortRouteCalls();
      visibleRef.current = false;
      abortSessionCalls();
    };
  }, [abortSessionCalls, appId, abortRouteCalls]);

  const reload = useCallback(() => {
    abortSessionCalls();
    abortRouteCalls();
    setRuntimeError(null);
    setReloadInsets({ top: topInset, dock: dockInset });
    setGeneration((current) => current + 1);
  }, [abortSessionCalls, dockInset, topInset, abortRouteCalls]);

  const clearRuntimeError = useCallback(() => {
    setRuntimeError(null);
  }, []);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent, document: MiniAppRuntimeDocument) => {
      if (!isMiniAppOrigin(event.nativeEvent.url, getMiniAppBaseUrl(document.runtimeKey))) return;
      const parsed = safeParseJson(event.nativeEvent.data);
      if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return;
      const message = parsed.value as MiniAppBridgeIncomingMessage;
      if (message.generation !== generationRef.current) return;
      const activeGeneration = message.generation;
      const sender = webViewRef.current;
      const reply = (response: MiniAppBridgeOutgoingMessage) => {
        if (sender === webViewRef.current) sendToWebView(response);
      };

      if (message.type === 'cherry:runtime-error') {
        setRuntimeError({
          message: message.message || t('miniApps.runner.runtimeError'),
          ...(message.stack ? { stack: message.stack } : {}),
        });
        return;
      }

      if (message.type === 'cherry:asset') {
        void document
          .readAsset(message.path)
          .then((asset) => {
            reply({
              type: 'cherry:res',
              generation: activeGeneration,
              id: message.id,
              ok: true,
              result: asset,
            });
          })
          .catch((error: unknown) => {
            reply({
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
        runtimeKey: document.runtimeKey,
        pickMedia,
        confirm: (permission, detail) =>
          new Promise<boolean>((resolve) => {
            alert.confirm({
              title: formatMiniAppPermissionLabel(permission, t),
              description: [
                appId,
                permission.startsWith('voice.')
                  ? detail === 'DeepSeek'
                    ? t('settings.voice.engine.deepseek')
                    : detail === 'system'
                      ? t('settings.voice.engine.system')
                      : t('settings.voice.engine.sensevoice')
                  : detail,
              ].join('\n'),
              confirmLabel: t('mcp.apps.allow'),
              onConfirm: () => resolve(true),
              onCancel: () => resolve(false),
            });
          }),
        isForegroundVisible: () =>
          sender === webViewRef.current &&
          visibleRef.current &&
          generationRef.current === activeGeneration,
        onAiChunk: (callId, chunk) => {
          reply({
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
          // Android pickers and mic prompts cover the activity. VoiceRuntime
          // distinguishes an actual background transition from its own prompt.
          message.method === 'voice.dictate' ||
            message.method === 'voice.transcribe' ||
            (typeof message.method === 'string' && message.method.startsWith('media.'))
            ? routeController.current.signal
            : sessionControllerRef.current.signal,
        )
        .then((result) => {
          reply({
            type: 'cherry:res',
            generation: activeGeneration,
            id: message.id,
            ok: true,
            result,
          });
        })
        .catch((error: unknown) => {
          reply({
            type: 'cherry:res',
            generation: activeGeneration,
            id: message.id,
            ok: false,
            error: toMiniAppBridgeError(error),
          });
        });
    },
    [appId, miniApps, sendToWebView, t, toast, alert, pickMedia],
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
