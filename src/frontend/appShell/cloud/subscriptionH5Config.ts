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
 * Resolves the active H5 subscription page URL from `${trustedOrigin}/app/subscription`
 * (or a dev override URL). Subscribed users stay on native management unless the caller
 * is keeping an active H5 purchase session mounted to show its completion state.
 */
export function resolveSubscriptionH5Url({
  isSubscribed,
  allowSubscribedH5 = false,
  trustedOrigin,
  devOverrideUrl,
}: {
  isSubscribed: boolean;
  allowSubscribedH5?: boolean;
  trustedOrigin?: string;
  devOverrideUrl?: string;
}): string | undefined {
  if (isSubscribed && !allowSubscribedH5) return undefined;
  if (devOverrideUrl && isAllowedSubscriptionH5Url(devOverrideUrl, { allowDevHosts: true })) {
    return devOverrideUrl.trim();
  }
  return buildDefaultSubscriptionH5Url(trustedOrigin);
}

export function isSameSubscriptionH5Origin(targetUrl: string, allowedUrl: string): boolean {
  return targetUrl === 'about:blank' || isSameSubscriptionH5MessageOrigin(targetUrl, allowedUrl);
}

export function isSameSubscriptionH5MessageOrigin(targetUrl: string, allowedUrl: string): boolean {
  try {
    const target = new URL(targetUrl);
    return (
      (target.protocol === 'https:' || target.protocol === 'http:') &&
      target.origin === new URL(allowedUrl).origin
    );
  } catch {
    return false;
  }
}
