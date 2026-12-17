import type { WebSurface } from '@cherrystudio/ui/components';
import { useProductColorScheme, useThemeColor } from '@cherrystudio/ui/utils';
import { randomUUID } from 'expo-crypto';
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useBackendModule } from '@/frontend/data';
import { getActiveProfile } from '@/shared/data/activeProfile';
import {
  createMiniAppDataChangedScript,
  createMiniAppHtml,
  createMiniAppReceiveScript,
  createMiniAppThemeSyncScript,
  miniAppOrigin,
  parseMiniAppBridgeMessage,
  type MiniAppNotifyTone,
  type MiniAppThemePayload,
} from '@/shared/miniApps';

const MINI_APP_THEME_TOKEN_NAMES = [
  'background',
  'background-subtle',
  'foreground',
  'muted-foreground',
  'card',
  'card-foreground',
  'secondary',
  'secondary-foreground',
  'primary',
  'primary-foreground',
  'border',
  'border-subtle',
  'destructive',
  'success',
  'warning',
  'info',
] as const;

export type MiniAppWebSurfaceRef = ComponentRef<typeof WebSurface>;

export type UseMiniAppWebViewBridgeInput = {
  appId: string;
  appName: string;
  version: number;
  html: string;
  onNotify?: (notice: { message: string; tone: MiniAppNotifyTone }) => void;
};

/**
 * Owns the sandboxed `WebSurface` bridge lifecycle:
 * - closure-bound per-mount nonce authentication
 * - live Cherry design-token CSS variable sync without reloading DOM state
 * - external Agent/user data mutation push notifications into the running Mini App
 * - validated RPC dispatch into `Backend.miniApps.handleBridgeRequest`
 */
export function useMiniAppWebViewBridge({
  appId,
  appName,
  version,
  html,
  onNotify,
}: UseMiniAppWebViewBridgeInput) {
  const miniApps = useBackendModule('miniApps');
  const colorScheme = useProductColorScheme();
  const [
    background,
    backgroundSubtle,
    foreground,
    mutedForeground,
    card,
    cardForeground,
    secondary,
    secondaryForeground,
    primary,
    primaryForeground,
    border,
    borderSubtle,
    destructive,
    success,
    warning,
    info,
  ] = useThemeColor(MINI_APP_THEME_TOKEN_NAMES);

  const theme = useMemo<MiniAppThemePayload>(
    () => ({
      colorScheme,
      tokens: {
        background,
        backgroundSubtle,
        foreground,
        mutedForeground,
        card,
        cardForeground,
        secondary,
        secondaryForeground,
        primary,
        primaryForeground,
        border,
        borderSubtle,
        destructive,
        success,
        warning,
        info,
        radius: '12px',
      },
    }),
    [
      background,
      backgroundSubtle,
      border,
      borderSubtle,
      card,
      cardForeground,
      colorScheme,
      destructive,
      foreground,
      info,
      mutedForeground,
      primary,
      primaryForeground,
      secondary,
      secondaryForeground,
      success,
      warning,
    ],
  );

  const [nonce] = useState(() => randomUUID());
  const [initialTheme] = useState(() => theme);
  const webViewRef = useRef<MiniAppWebSurfaceRef | null>(null);
  const latestThemeRef = useRef(theme);
  const onNotifyRef = useRef(onNotify);
  const generation = useRef(0);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  const handleLoadStart = useCallback(() => {
    generation.current += 1;
  }, []);

  useLayoutEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  // Build HTML against the initial theme so live theme switches push CSS variables without reloading the page.
  const wrappedHtml = useMemo(
    () =>
      createMiniAppHtml({
        app: { id: appId, name: appName, version },
        html,
        nonce,
        theme: initialTheme,
      }),
    [appId, appName, html, initialTheme, nonce, version],
  );

  const source = useMemo(
    () => ({ baseUrl: miniAppOrigin(getActiveProfile().id, appId), html: wrappedHtml }),
    [appId, wrappedHtml],
  );

  useEffect(() => {
    latestThemeRef.current = theme;
    webViewRef.current?.injectJavaScript(createMiniAppThemeSyncScript(theme));
  }, [theme]);

  // Re-sync the latest theme whenever the WebView reloads or remounts (e.g. rollback or manual reload).
  const handleLoadEnd = useCallback(() => {
    webViewRef.current?.injectJavaScript(createMiniAppThemeSyncScript(latestThemeRef.current));
  }, []);

  useEffect(() => {
    return miniApps.subscribe((event) => {
      if (event.appId !== appId) return;
      if (event.kind !== 'data-mutated' && event.kind !== 'data-undone') return;
      if (event.actor === 'app') return;
      webViewRef.current?.injectJavaScript(
        createMiniAppDataChangedScript({
          appId: event.appId,
          actor: event.actor ?? 'user',
          kind: event.kind === 'data-mutated' ? 'mutated' : 'undone',
          mutationId: event.mutationId ?? null,
          summary: event.summary ?? '',
        }),
      );
    });
  }, [appId, miniApps]);

  const handleMessage = useCallback(
    async (rawData: string) => {
      const request = parseMiniAppBridgeMessage(rawData, nonce);
      if (!request || !webViewRef.current) return;
      const requestGeneration = generation.current;
      const handled = await miniApps.handleBridgeRequest(appId, request);
      if (requestGeneration !== generation.current || !webViewRef.current) return;
      webViewRef.current?.injectJavaScript(createMiniAppReceiveScript(handled.response));
      if (handled.notify) {
        onNotifyRef.current?.(handled.notify);
      }
    },
    [appId, miniApps, nonce],
  );

  return {
    handleLoadStart,
    handleLoadEnd,
    handleMessage,
    source,
    webViewRef,
  };
}
