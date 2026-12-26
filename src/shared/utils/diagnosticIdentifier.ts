const CREDENTIAL_PATTERN =
  /(?:^|[^a-z0-9])(?:sk-|sk_|ghp_|github_pat_|gho_|ghu_|ghs_|ghr_|Bearer|eyJ)/i;
const IPV4_PATTERN = /(?:^|[^0-9])(?:\d{1,3}\.){3}\d{1,3}(?:[^0-9]|$)/;
const HOST_PORT_PATTERN = /:\d{2,5}(?:[/@([]|$)|:\d+\//;
const DOTTED_PATH_PREFIX_PATTERN = /(?:^|\/)[^/]*\.[^/]*\//;
const HOSTNAME_SUFFIX_PATTERN =
  /\.(?:com|net|org|io|co|ai|cn|dev|app|cloud|gov|edu|mil|int|info|biz|me|xyz|top|cc|tv|gg|sh|uk|de|fr|jp|kr|au|ca|sg|hk|tw|ru|eu|us|local|localhost|internal|corp|lan|home|arpa|localdomain|example|test|invalid)(?:$|\/|:|@|\(|\[)/i;
const LONG_NUMERIC_ID_PATTERN = /\d{9,}/;
export const MAX_DIAGNOSTIC_NUMERIC_CODE = 99_999_999;
const UUID_OR_LONG_HEX_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,}/i;

function hasNetworkAddressLikeSegment(value: string): boolean {
  return (
    value.includes('::') ||
    IPV4_PATTERN.test(value) ||
    HOST_PORT_PATTERN.test(value) ||
    DOTTED_PATH_PREFIX_PATTERN.test(value) ||
    HOSTNAME_SUFFIX_PATTERN.test(value)
  );
}

/**
 * Bounded diagnostic identifiers, excluding free text, URLs, paths and recognizable credentials.
 * `|` joins the call and item ids of OpenAI Responses tool calls.
 */
export function diagnosticIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 160) return undefined;
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:/|-]*$/.test(value) ||
    value.includes('://') ||
    /^[a-z]:\//i.test(value)
  )
    return undefined;
  if (CREDENTIAL_PATTERN.test(value)) return undefined;
  return value;
}

/**
 * Bounded symbolic/numeric error codes, rejecting private network addresses, hostnames, paths,
 * UUID/hex tokens and long numeric IDs (such as order/account/timestamp identifiers).
 */
export function diagnosticErrorCode(value: unknown): string | undefined {
  const base = diagnosticIdentifier(value);
  if (base === undefined || base.length > 80) return undefined;
  if (
    base.includes('/') ||
    base.includes('..') ||
    base.startsWith('.') ||
    base.endsWith('.') ||
    /\..*\./.test(base) ||
    hasNetworkAddressLikeSegment(base) ||
    LONG_NUMERIC_ID_PATTERN.test(base) ||
    UUID_OR_LONG_HEX_PATTERN.test(base)
  )
    return undefined;
  return base;
}

const PROVIDER_MODEL_IDENTIFIER_PATTERNS = [
  // CherryIn tier tags, e.g. deepseek/deepseek-v3.2(free)
  /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*\([a-zA-Z0-9._-]{1,16}\)$/,
  // Claude Code context tags, e.g. claude-opus-4-6[1m]
  /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*\[[a-zA-Z0-9._-]{1,16}\]$/,
  // Lanyun MaaS paths, explicitly anchored to /maas/ so local filesystem paths remain rejected
  /^\/maas\/[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/,
  // OpenRouter alias prefixes (~org/model); ~/... and ~user/nested/path home paths remain rejected
  /^~[a-zA-Z0-9][a-zA-Z0-9_-]*\/[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/,
  // Vertex AI version suffixes (@default, @20250514, @001); email domains remain rejected
  /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*@(?:default|\d{6,8}|\d{3})$/,
];

/**
 * Bounded model identifiers, extending `diagnosticIdentifier` only for documented provider model
 * syntaxes while continuing to exclude emails, local paths, URLs, network hosts/IPs, credentials
 * and free text.
 */
export function diagnosticModelIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 160) return undefined;
  if (
    value.includes('..') ||
    value.includes('://') ||
    /^[a-z]:\//i.test(value) ||
    CREDENTIAL_PATTERN.test(value) ||
    hasNetworkAddressLikeSegment(value)
  )
    return undefined;
  const standard = diagnosticIdentifier(value);
  if (standard !== undefined) return standard;
  return PROVIDER_MODEL_IDENTIFIER_PATTERNS.some((pattern) => pattern.test(value))
    ? value
    : undefined;
}
