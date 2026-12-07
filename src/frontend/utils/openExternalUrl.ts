import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

const DIRECT_EXTERNAL_HOSTS = new Set([
  'apps.apple.com',
  'apps.apple.com.cn',
  'itunes.apple.com',
  'play.google.com',
]);
const DIRECT_EXTERNAL_SCHEMES = new Set(['mailto:', 'tel:', 'sms:', 'geo:']);

export type OpenInAppBrowserOptions = WebBrowser.WebBrowserOpenOptions & {
  signal?: AbortSignal;
  fallbackToSystemBrowser?: boolean;
};

let nextBrowserSessionId = 0;
let activeBrowserSessionId: number | null = null;
let pendingBrowserDismiss: Promise<void> | null = null;

function getInAppBrowserOptions<
  T extends WebBrowser.WebBrowserOpenOptions = WebBrowser.WebBrowserOpenOptions,
>(overrides?: T): T {
  const presentationStyle =
    WebBrowser.WebBrowserPresentationStyle?.PAGE_SHEET ??
    ('pageSheet' as WebBrowser.WebBrowserPresentationStyle);

  return {
    // Keep Android Custom Tabs in Cherry's own task so deep-link returns
    // and app switching do not leave a separate blank browser task in Recents.
    createTask: false,
    showInRecents: false,
    showTitle: true,
    presentationStyle,
    dismissButtonStyle: 'close',
    ...overrides,
  } as T;
}

function dismissBrowserSession(sessionId: number): void {
  if (Platform?.OS !== 'ios' || activeBrowserSessionId !== sessionId) {
    return;
  }
  activeBrowserSessionId = null;
  const run = (async () => {
    try {
      await WebBrowser.dismissBrowser?.();
    } catch {
      // Ignore when no in-app browser is presented.
    }
  })();
  const tracked = run.finally(() => {
    if (pendingBrowserDismiss === tracked) {
      pendingBrowserDismiss = null;
    }
  });
  pendingBrowserDismiss = tracked;
}

export async function openInAppBrowser(
  url: string,
  options?: OpenInAppBrowserOptions,
): Promise<WebBrowser.WebBrowserResult | undefined> {
  const { signal, fallbackToSystemBrowser, ...browserOptions } = options ?? {};
  if (signal?.aborted) {
    return undefined;
  }

  const isIos = Platform?.OS === 'ios';
  if (isIos) {
    for (;;) {
      const dismiss = pendingBrowserDismiss;
      if (!dismiss) {
        break;
      }
      await dismiss;
      if (signal?.aborted) {
        return undefined;
      }
    }
  }

  if (isIos && activeBrowserSessionId !== null) {
    return {
      type:
        WebBrowser.WebBrowserResultType?.LOCKED ?? ('locked' as WebBrowser.WebBrowserResultType),
    };
  }

  const sessionId = ++nextBrowserSessionId;
  const onAbort = () => {
    dismissBrowserSession(sessionId);
  };
  if (isIos) {
    activeBrowserSessionId = sessionId;
    signal?.addEventListener('abort', onAbort, { once: true });
  }

  try {
    return await WebBrowser.openBrowserAsync(url, getInAppBrowserOptions(browserOptions));
  } catch (error) {
    if (isIos) {
      signal?.removeEventListener('abort', onAbort);
      if (activeBrowserSessionId === sessionId) {
        activeBrowserSessionId = null;
      }
    }
    if (fallbackToSystemBrowser) {
      if (!signal?.aborted) {
        await Linking.openURL(url);
      }
      return undefined;
    }
    throw error;
  } finally {
    if (isIos) {
      signal?.removeEventListener('abort', onAbort);
      if (activeBrowserSessionId === sessionId) {
        activeBrowserSessionId = null;
      }
    }
  }
}

export async function openAuthBrowserSession(
  url: string,
  redirectUrl?: string | null,
  options?: WebBrowser.AuthSessionOpenOptions,
): Promise<WebBrowser.WebBrowserAuthSessionResult> {
  return WebBrowser.openAuthSessionAsync(url, redirectUrl, getInAppBrowserOptions(options));
}

export async function openSystemBrowserUrl(url: string): Promise<void> {
  const targetUrl = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('Expected a valid HTTPS URL');
  }
  if (parsed.protocol !== 'https:') throw new Error('Expected a valid HTTPS URL');
  await Linking.openURL(targetUrl);
}

export async function openAlipayAppUrl(url: string): Promise<'opened' | 'unavailable'> {
  const targetUrl = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('Expected an alipays: URL');
  }
  if (parsed.protocol !== 'alipays:') throw new Error('Expected an alipays: URL');
  try {
    if (!(await Linking.canOpenURL(targetUrl))) return 'unavailable';
    await Linking.openURL(targetUrl);
    return 'opened';
  } catch {
    return 'unavailable';
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  const targetUrl = url.trim();

  if (!targetUrl) {
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    // File and document URIs need the file viewer's permissions and sharing flow.
    // Passing them to a browser Activity can crash Android outside this JS catch.
    if (DIRECT_EXTERNAL_SCHEMES.has(parsed.protocol)) {
      await Linking.openURL(targetUrl).catch(() => undefined);
    }
    return;
  }

  if (DIRECT_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    await Linking.openURL(targetUrl).catch(() => undefined);
    return;
  }

  await openInAppBrowser(targetUrl, { fallbackToSystemBrowser: true }).catch(() => undefined);
}
