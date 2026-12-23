import { parseHttpsUrl, resolveOriginBoundHttpsUrl } from '@/shared/contracts/cloud';

const MAX_DEV_URL_LENGTH = 2048;

export const DEFAULT_SUBSCRIPTION_H5_PATH = '/app/subscription';

export function buildDefaultSubscriptionH5Url(
  trustedOrigin: string | undefined,
): string | undefined {
  if (!trustedOrigin) return undefined;
  const parsed = parseHttpsUrl(trustedOrigin);
  if (!parsed) return undefined;
  return `${parsed.origin}${DEFAULT_SUBSCRIPTION_H5_PATH}`;
}

function isDevHttpHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '10.0.2.2') {
    return true;
  }
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(normalized);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => octet < 0 || octet > 255)) return false;
  const [a, b] = octets;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function isAllowedDevHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_DEV_URL_LENGTH || /\p{Cc}/u.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'http:' &&
      !parsed.username &&
      !parsed.password &&
      isDevHttpHost(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function isAllowedSubscriptionH5Url(
  rawUrl: string,
  options?: { trustedOrigin?: string; allowDevHosts?: boolean },
): boolean {
  if (options?.allowDevHosts) {
    return parseHttpsUrl(rawUrl) !== undefined || isAllowedDevHttpUrl(rawUrl);
  }
  if (options?.trustedOrigin !== undefined) {
    return resolveOriginBoundHttpsUrl(rawUrl, options.trustedOrigin) !== undefined;
  }
  return parseHttpsUrl(rawUrl) !== undefined;
}

/**
 * Resolves the active H5 subscription page URL for unsubscribed sheets.
 * Prefers an explicit same-origin server URL and otherwise derives `${trustedOrigin}/app/subscription`.
 * Active subscriptions always stay on the native management surface.
 */
export function resolveSubscriptionH5Url({
  serverUrl,
  isSubscribed,
  trustedOrigin,
  devOverrideUrl,
}: {
  serverUrl?: string;
  isSubscribed: boolean;
  trustedOrigin?: string;
  devOverrideUrl?: string;
}): string | undefined {
  if (isSubscribed) return undefined;
  if (devOverrideUrl && isAllowedSubscriptionH5Url(devOverrideUrl, { allowDevHosts: true })) {
    return devOverrideUrl.trim();
  }
  if (serverUrl !== undefined && serverUrl.trim().length > 0) {
    return isAllowedSubscriptionH5Url(serverUrl, { trustedOrigin, allowDevHosts: false })
      ? serverUrl.trim()
      : undefined;
  }
  return buildDefaultSubscriptionH5Url(trustedOrigin);
}

export function isSameSubscriptionH5Origin(targetUrl: string, allowedUrl: string): boolean {
  if (targetUrl === 'about:blank') return true;
  try {
    return new URL(targetUrl).origin === new URL(allowedUrl).origin;
  } catch {
    return false;
  }
}
