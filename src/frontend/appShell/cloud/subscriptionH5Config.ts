const PRODUCTION_ALLOWED_HOSTS = ['cherryai.com.cn', 'cherryai.com', 'cherry-ai.com'] as const;
const MAX_URL_LENGTH = 2048;

function hasControlChars(value: string): boolean {
  return /\p{Cc}/u.test(value);
}

function isProductionAllowedHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return PRODUCTION_ALLOWED_HOSTS.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`),
  );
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

export function isAllowedSubscriptionH5Url(
  rawUrl: string,
  options?: { allowDevHosts?: boolean },
): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || hasControlChars(trimmed)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (options?.allowDevHosts) {
    if (parsed.protocol === 'https:') return true;
    return parsed.protocol === 'http:' && isDevHttpHost(parsed.hostname);
  }
  return parsed.protocol === 'https:' && isProductionAllowedHost(parsed.hostname);
}

/**
 * Resolves the active H5 subscription page URL for unsubscribed sheets.
 * Active subscriptions always stay on the native management surface.
 */
export function resolveSubscriptionH5Url({
  serverUrl,
  isSubscribed,
  devOverrideUrl,
}: {
  serverUrl?: string;
  isSubscribed: boolean;
  devOverrideUrl?: string;
}): string | undefined {
  if (isSubscribed) return undefined;
  if (devOverrideUrl && isAllowedSubscriptionH5Url(devOverrideUrl, { allowDevHosts: true })) {
    return devOverrideUrl.trim();
  }
  if (serverUrl && isAllowedSubscriptionH5Url(serverUrl, { allowDevHosts: false })) {
    return serverUrl.trim();
  }
  return undefined;
}

export function isSameSubscriptionH5Origin(targetUrl: string, allowedUrl: string): boolean {
  if (targetUrl === 'about:blank') return true;
  try {
    return new URL(targetUrl).origin === new URL(allowedUrl).origin;
  } catch {
    return false;
  }
}
