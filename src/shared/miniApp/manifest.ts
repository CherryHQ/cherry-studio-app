import {
  MINI_APP_ERROR_NAMES,
  MINI_APP_LIMITS,
  MINI_APP_PERMISSION_LEAVES,
  type MiniAppBridgeError,
  type MiniAppDistributionManifest,
  type MiniAppErrorName,
  type MiniAppInstallDisposition,
  type MiniAppLocalizedText,
  type MiniAppManifest,
  type MiniAppPermissionLeaf,
  type MiniAppPermissionToken,
  type MiniAppPermissionWildcard,
  type MiniAppRecord,
} from './types';

const REVERSE_DNS_ID_PATTERN = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+$/;
const WINDOWS_RESERVED_SEGMENT = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const BARE_HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const PERMISSION_LEAF_SET = new Set<string>(MINI_APP_PERMISSION_LEAVES);

const WILDCARD_EXPANSION: Readonly<
  Record<MiniAppPermissionWildcard, readonly MiniAppPermissionLeaf[]>
> = {
  'ai.*': ['ai.chat'],
  'db.*': ['db.read', 'db.write'],
  'voice.*': ['voice.speak', 'voice.dictate', 'voice.transcribe'],
  'media.*': ['media.pickImage', 'media.takePhoto', 'media.pickFile'],

  'storage.*': ['storage.get', 'storage.set', 'storage.delete', 'storage.keys'],
  'file.*': ['file.save', 'file.load', 'file.list', 'file.delete', 'file.export'],
  'notification.*': ['notification.show'],
  'network.*': ['network.fetch'],
  'clipboard.*': ['clipboard.read', 'clipboard.write'],
};

export class MiniAppError extends Error {
  readonly code: MiniAppErrorName;

  constructor(code: MiniAppErrorName, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = code;
    this.code = code;
  }

  toBridgeError(): MiniAppBridgeError {
    return { name: this.code, message: this.message };
  }
}

export function isMiniAppError(value: unknown): value is MiniAppError {
  return value instanceof MiniAppError;
}

export function toMiniAppBridgeError(error: unknown): MiniAppBridgeError {
  if (error instanceof MiniAppError) return error.toBridgeError();
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    'message' in error &&
    typeof error.name === 'string' &&
    typeof error.message === 'string' &&
    (MINI_APP_ERROR_NAMES as readonly string[]).includes(error.name)
  ) {
    return { name: error.name as MiniAppErrorName, message: error.message };
  }
  return {
    name: 'Internal',
    message: error instanceof Error && error.message ? error.message : 'Unexpected MiniApp error.',
  };
}

export function isValidMiniAppId(id: string): boolean {
  if (id.length === 0 || id.length > MINI_APP_LIMITS.maxIdLength) return false;
  if (!REVERSE_DNS_ID_PATTERN.test(id)) return false;
  const firstSegment = id.split('.')[0] ?? '';
  if (WINDOWS_RESERVED_SEGMENT.test(firstSegment)) return false;
  return true;
}

export function isValidSemver(version: string): boolean {
  return (
    version.length > 0 &&
    version.length <= MINI_APP_LIMITS.maxVersionLength &&
    SEMVER_PATTERN.test(version)
  );
}

/** Compares two validated semver strings: -1 if a < b, 0 if equal, 1 if a > b. */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const ma = SEMVER_PATTERN.exec(a);
  const mb = SEMVER_PATTERN.exec(b);
  if (!ma || !mb) return a === b ? 0 : a < b ? -1 : 1;
  for (let i = 1; i <= 3; i++) {
    const na = Number(ma[i]);
    const nb = Number(mb[i]);
    if (na !== nb) return na < nb ? -1 : 1;
  }
  const preA = ma[4];
  const preB = mb[4];
  if (preA === preB) return 0;
  if (!preA) return 1;
  if (!preB) return -1;
  const partsA = preA.split('.');
  const partsB = preB.split('.');
  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i++) {
    const pa = partsA[i];
    const pb = partsB[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    if (pa === pb) continue;
    const numA = /^\d+$/.test(pa);
    const numB = /^\d+$/.test(pb);
    if (numA && numB) return Number(pa) < Number(pb) ? -1 : 1;
    if (numA) return -1;
    if (numB) return 1;
    return pa < pb ? -1 : 1;
  }
  return 0;
}

export function resolveInstallDisposition(
  existingVersion: string,
  incomingVersion: string,
): MiniAppInstallDisposition {
  const cmp = compareSemver(incomingVersion, existingVersion);
  if (cmp > 0) return 'upgrade';
  if (cmp === 0) return 'reinstall';
  return 'downgrade';
}

/** Normalizes and validates a POSIX package-relative path (rejecting traversal, leading slash, backslashes, and `__cherry`). */
export function normalizePackagePath(raw: string): string | null {
  if (!raw || raw.includes('\\') || raw.includes('\0')) return null;
  let cleaned = raw;
  while (cleaned.startsWith('./')) cleaned = cleaned.slice(2);
  if (!cleaned || cleaned.startsWith('/') || cleaned.endsWith('/')) return null;
  const segments = cleaned.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  if (segments[0]?.toLowerCase() === '__cherry') return null;
  return segments.join('/');
}

export function isValidNetworkHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  if (normalized !== host || !normalized) return false;
  if (normalized.includes('://') || normalized.includes('/') || normalized.includes(':'))
    return false;
  if (normalized.startsWith('*') || IPV4_PATTERN.test(normalized)) return false;
  if (/(?:^|\.)(?:localhost|local|internal)$/.test(normalized)) return false;
  return BARE_HOSTNAME_PATTERN.test(normalized);
}

export function isPermissionToken(value: unknown): value is MiniAppPermissionToken {
  if (typeof value !== 'string') return false;
  return PERMISSION_LEAF_SET.has(value) || Object.hasOwn(WILDCARD_EXPANSION, value);
}

export function expandPermissions(
  tokens: readonly MiniAppPermissionToken[] | undefined,
): MiniAppPermissionLeaf[] {
  if (!tokens?.length) return [];
  const leaves = new Set<MiniAppPermissionLeaf>();
  for (const token of tokens) {
    if (Object.hasOwn(WILDCARD_EXPANSION, token)) {
      for (const leaf of WILDCARD_EXPANSION[token as MiniAppPermissionWildcard]) {
        leaves.add(leaf);
      }
    } else if (PERMISSION_LEAF_SET.has(token)) {
      leaves.add(token as MiniAppPermissionLeaf);
    }
  }
  return [...leaves];
}

const TRADITIONAL_ZH = ['zh-tw', 'zh-hant', 'zh-hk', 'zh-mo', 'zh', 'zh-cn', 'zh-hans', 'zh-sg'];
const SIMPLIFIED_ZH = ['zh-cn', 'zh-hans', 'zh', 'zh-sg', 'zh-tw', 'zh-hant', 'zh-hk', 'zh-mo'];
const ENGLISH_TAGS = ['en', 'en-us', 'en-gb'];

function normalizeLocaleKey(tag: string): string {
  return tag.trim().toLowerCase().replaceAll('_', '-');
}

function pickLocalizedEntry(
  byTag: ReadonlyMap<string, string>,
  candidates: readonly string[],
  prefix?: string,
): string | undefined {
  for (const tag of candidates) {
    const hit = byTag.get(tag);
    if (hit) return hit;
  }
  if (prefix) {
    for (const [key, text] of byTag) {
      if (key.startsWith(prefix)) return text;
    }
  }
  return undefined;
}

export function resolveLocalizedText(
  value: MiniAppLocalizedText | undefined,
  locale = 'en',
): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';

  const sortedEntries = Object.entries(value)
    .filter((e): e is [string, string] => typeof e[1] === 'string' && Boolean(e[1].trim()))
    .map(([key, text]) => [normalizeLocaleKey(key), text.trim()] as const)
    .filter(([key]) => Boolean(key))
    .sort(([a], [b]) => a.localeCompare(b));
  if (sortedEntries.length === 0) return '';

  const byTag = new Map<string, string>();
  for (const [key, text] of sortedEntries) {
    if (!byTag.has(key)) byTag.set(key, text);
  }

  const normalized = normalizeLocaleKey(locale);
  const exact = byTag.get(normalized);
  if (exact) return exact;

  const parts = normalized.split('-');
  const base = parts[0];
  if (base === 'zh') {
    const traditional =
      !parts.includes('hans') &&
      (parts.includes('hant') || parts.some((p) => p === 'tw' || p === 'hk' || p === 'mo'));
    const zhHit = pickLocalizedEntry(byTag, traditional ? TRADITIONAL_ZH : SIMPLIFIED_ZH, 'zh-');
    if (zhHit) return zhHit;
  } else if (base) {
    const baseHit = pickLocalizedEntry(byTag, [base], `${base}-`);
    if (baseHit) return baseHit;
  }

  return (
    pickLocalizedEntry(byTag, ENGLISH_TAGS, 'en-') ??
    pickLocalizedEntry(byTag, SIMPLIFIED_ZH) ??
    sortedEntries[0]![1]
  );
}

function parseLocalizedField(
  raw: unknown,
  field: string,
  maxLength: number,
  required: boolean,
): MiniAppLocalizedText | undefined {
  if (raw === undefined || raw === null) {
    if (required) throw new MiniAppError('InvalidArgument', `manifest.${field} is required.`);
    return undefined;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (required && !trimmed) {
      throw new MiniAppError('InvalidArgument', `manifest.${field} must not be empty.`);
    }
    if (trimmed.length > maxLength) {
      throw new MiniAppError(
        'InvalidArgument',
        `manifest.${field} exceeds ${maxLength} characters.`,
      );
    }
    return trimmed;
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [lang, text] of Object.entries(raw as Record<string, unknown>)) {
      if (!lang.trim() || typeof text !== 'string') {
        throw new MiniAppError(
          'InvalidArgument',
          `manifest.${field} localized entries must be strings.`,
        );
      }
      const trimmed = text.trim();
      if (trimmed.length > maxLength) {
        throw new MiniAppError(
          'InvalidArgument',
          `manifest.${field}.${lang} exceeds ${maxLength} characters.`,
        );
      }
      if (trimmed) out[lang.trim()] = trimmed;
    }
    if (Object.keys(out).length > MINI_APP_LIMITS.maxLocaleEntries) {
      throw new MiniAppError(
        'InvalidArgument',
        `manifest.${field} exceeds ${MINI_APP_LIMITS.maxLocaleEntries} locales.`,
      );
    }
    if (required && Object.keys(out).length === 0) {
      throw new MiniAppError(
        'InvalidArgument',
        `manifest.${field} must contain at least one non-empty localization.`,
      );
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  throw new MiniAppError(
    'InvalidArgument',
    `manifest.${field} must be a string or localized string map.`,
  );
}

/**
 * Normalizes an authored localized manifest field so packages created on Mobile satisfy
 * Desktop's strict schema (`en` or `zh` required, <= 20 locales) without losing regional overrides.
 */
export function normalizeLocalizedManifestField(
  raw: unknown,
  field: string,
  maxLength: number,
  required: boolean,
): MiniAppLocalizedText | undefined {
  const parsed = parseLocalizedField(raw, field, maxLength, required);
  if (parsed === undefined || typeof parsed === 'string') return parsed;

  const byLower = new Map<string, string>();
  const originalKeys = new Map<string, string>();
  for (const [rawKey, text] of Object.entries(parsed)) {
    const canonical = rawKey.trim().replaceAll('_', '-');
    const lower = canonical.toLowerCase();
    if (!byLower.has(lower)) {
      byLower.set(lower, text);
      originalKeys.set(lower, canonical);
    }
  }

  const zhValue = pickLocalizedEntry(byLower, SIMPLIFIED_ZH);
  const enValue = pickLocalizedEntry(byLower, ENGLISH_TAGS, 'en-');
  if (!enValue && !zhValue) {
    throw new MiniAppError(
      'InvalidArgument',
      `manifest.${field} localized map must provide at least "en" or "zh".`,
    );
  }

  const normalized: Record<string, string> = {
    ...(enValue ? { en: enValue } : {}),
    ...(zhValue ? { zh: zhValue } : {}),
  };
  for (const [lower, text] of byLower) {
    if (lower === 'en' || lower === 'zh') continue;
    if ((lower === 'en-us' || lower === 'en-gb') && text === enValue) continue;
    if ((lower === 'zh-cn' || lower === 'zh-hans') && text === zhValue) continue;
    normalized[originalKeys.get(lower)!] = text;
  }
  if (Object.keys(normalized).length > MINI_APP_LIMITS.maxLocaleEntries) {
    throw new MiniAppError(
      'InvalidArgument',
      `manifest.${field} exceeds ${MINI_APP_LIMITS.maxLocaleEntries} locales.`,
    );
  }
  return normalized;
}

function parsePermissionsField(
  raw: unknown,
  field: 'permissions' | 'optionalPermissions',
): MiniAppPermissionToken[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new MiniAppError('InvalidArgument', `manifest.${field} must be an array.`);
  }
  if (raw.length > MINI_APP_LIMITS.maxPermissionsCount) {
    throw new MiniAppError(
      'InvalidArgument',
      `manifest.${field} exceeds ${MINI_APP_LIMITS.maxPermissionsCount} entries.`,
    );
  }
  const seen = new Set<string>();
  const result: MiniAppPermissionToken[] = [];
  for (const item of raw) {
    if (!isPermissionToken(item)) {
      throw new MiniAppError(
        'InvalidArgument',
        `manifest.${field} contains an unsupported permission: ${String(item)}`,
      );
    }
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

function parseHttpsUrl(raw: unknown, field: string): string {
  if (typeof raw !== 'string') {
    throw new MiniAppError('InvalidArgument', `${field} must be an HTTPS URL string.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new MiniAppError('InvalidArgument', `${field} is not a valid URL.`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new MiniAppError('InvalidArgument', `${field} must be an HTTPS URL without credentials.`);
  }
  return parsed.toString();
}

export type ParsedMiniAppManifest = {
  manifest: MiniAppManifest;
  requiredPermissions: MiniAppPermissionLeaf[];
  optionalPermissions: MiniAppPermissionLeaf[];
  networkHosts: string[];
};

export function parseMiniAppManifest(raw: unknown): ParsedMiniAppManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MiniAppError('InvalidArgument', 'manifest.json must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.id !== 'string' || !isValidMiniAppId(obj.id)) {
    throw new MiniAppError(
      'InvalidArgument',
      'manifest.id must be a lowercase reverse-DNS identifier (e.g. com.example.my-app).',
    );
  }

  const name = parseLocalizedField(obj.name, 'name', MINI_APP_LIMITS.maxNameLength, true)!;
  const description = parseLocalizedField(
    obj.description,
    'description',
    MINI_APP_LIMITS.maxDescriptionLength,
    true,
  )!;

  if (typeof obj.version !== 'string' || !isValidSemver(obj.version)) {
    throw new MiniAppError('InvalidArgument', 'manifest.version must be a valid semver string.');
  }

  if (typeof obj.entry !== 'string') {
    throw new MiniAppError('InvalidArgument', 'manifest.entry is required.');
  }
  const entry = normalizePackagePath(obj.entry);
  if (!entry || !/\.html?$/i.test(entry)) {
    throw new MiniAppError(
      'InvalidArgument',
      'manifest.entry must be a safe relative HTML path (e.g. index.html).',
    );
  }

  let icon: MiniAppManifest['icon'];
  if (obj.icon !== undefined) {
    if (!obj.icon || typeof obj.icon !== 'object' || Array.isArray(obj.icon)) {
      throw new MiniAppError('InvalidArgument', 'manifest.icon must be an object.');
    }
    const iconObj = obj.icon as Record<string, unknown>;
    const iconPath = typeof iconObj.path === 'string' ? normalizePackagePath(iconObj.path) : null;
    const sha256 = typeof iconObj.sha256 === 'string' ? iconObj.sha256.trim().toLowerCase() : '';
    if (!iconPath || !SHA256_HEX_PATTERN.test(sha256)) {
      throw new MiniAppError(
        'InvalidArgument',
        'manifest.icon requires a safe relative path and a 64-character lowercase hex sha256.',
      );
    }
    icon = { path: iconPath, sha256 };
  }

  const releaseNotes = parseLocalizedField(
    obj.releaseNotes,
    'releaseNotes',
    MINI_APP_LIMITS.maxReleaseNotesLength,
    false,
  );
  const permissions = parsePermissionsField(obj.permissions, 'permissions');
  const optionalPermissionTokens = parsePermissionsField(
    obj.optionalPermissions,
    'optionalPermissions',
  );
  const requiredLeaves = expandPermissions(permissions);
  const optionalLeaves = expandPermissions(optionalPermissionTokens);
  const requiredSet = new Set<MiniAppPermissionLeaf>(requiredLeaves);
  for (const leaf of optionalLeaves) {
    if (requiredSet.has(leaf)) {
      throw new MiniAppError(
        'InvalidArgument',
        `manifest.optionalPermissions overlaps with manifest.permissions on "${leaf}".`,
      );
    }
  }

  const networkHosts: string[] = [];
  if (obj.network !== undefined) {
    if (!Array.isArray(obj.network)) {
      throw new MiniAppError('InvalidArgument', 'manifest.network must be an array of hostnames.');
    }
    const unique = new Set<string>();
    for (const host of obj.network) {
      if (typeof host !== 'string' || !isValidNetworkHost(host)) {
        throw new MiniAppError(
          'InvalidArgument',
          `manifest.network contains an invalid hostname: ${String(host)}`,
        );
      }
      if (unique.has(host)) {
        throw new MiniAppError(
          'InvalidArgument',
          `manifest.network contains duplicate hostname: ${host}`,
        );
      }
      unique.add(host);
      networkHosts.push(host);
    }
    if (networkHosts.length > MINI_APP_LIMITS.maxNetworkHosts) {
      throw new MiniAppError(
        'InvalidArgument',
        `manifest.network exceeds ${MINI_APP_LIMITS.maxNetworkHosts} hosts.`,
      );
    }
  }

  const hasNetworkFetch =
    requiredSet.has('network.fetch') || optionalLeaves.includes('network.fetch');
  if (networkHosts.length > 0 && !hasNetworkFetch) {
    throw new MiniAppError(
      'InvalidArgument',
      'manifest.network requires network.fetch permission.',
    );
  }
  if (hasNetworkFetch && networkHosts.length === 0) {
    throw new MiniAppError(
      'InvalidArgument',
      'network.fetch permission requires at least one hostname in manifest.network.',
    );
  }

  let update: MiniAppManifest['update'];
  if (obj.update !== undefined) {
    if (!obj.update || typeof obj.update !== 'object' || Array.isArray(obj.update)) {
      throw new MiniAppError('InvalidArgument', 'manifest.update must be an object.');
    }
    const updateObj = obj.update as Record<string, unknown>;
    update = {
      url: parseHttpsUrl(updateObj.url, 'manifest.update.url'),
      ...(updateObj.urlCn !== undefined
        ? { urlCn: parseHttpsUrl(updateObj.urlCn, 'manifest.update.urlCn') }
        : {}),
    };
  }

  const manifest: MiniAppManifest = {
    id: obj.id,
    name,
    description,
    version: obj.version,
    entry,
    ...(icon ? { icon } : {}),
    ...(releaseNotes !== undefined ? { releaseNotes } : {}),
    ...(permissions.length ? { permissions } : {}),
    ...(optionalPermissionTokens.length ? { optionalPermissions: optionalPermissionTokens } : {}),
    ...(networkHosts.length ? { network: networkHosts } : {}),
    ...(update ? { update } : {}),
  };

  return {
    manifest,
    requiredPermissions: requiredLeaves,
    optionalPermissions: optionalLeaves,
    networkHosts,
  };
}

export function evaluateMiniAppUpdateEligibility(input: {
  installed: MiniAppRecord | null;
  incomingVersion: string;
  incomingRequiredPermissions: readonly MiniAppPermissionLeaf[];
  incomingNetworkHosts: readonly string[];
  incomingFileEntryId?: string;
}): {
  isAlreadyApplied: boolean;
  canOneTapUpdate: boolean;
  disposition: MiniAppInstallDisposition;
} {
  const {
    installed,
    incomingVersion,
    incomingRequiredPermissions,
    incomingNetworkHosts,
    incomingFileEntryId,
  } = input;
  const isAlreadyApplied = Boolean(
    installed &&
    incomingFileEntryId &&
    installed.source.kind === 'agent' &&
    installed.source.fileEntryId === incomingFileEntryId,
  );
  const disposition: MiniAppInstallDisposition = installed
    ? resolveInstallDisposition(installed.manifest.version, incomingVersion)
    : 'install';
  const canOneTapUpdate = Boolean(
    installed &&
    !isAlreadyApplied &&
    disposition !== 'downgrade' &&
    incomingRequiredPermissions.every((perm) => installed.grantedPermissions.includes(perm)) &&
    incomingNetworkHosts.every((host) => installed.networkHosts.includes(host)),
  );
  return { isAlreadyApplied, canOneTapUpdate, disposition };
}

export function parseMiniAppDistributionManifest(
  raw: unknown,
  manifestUrl: string,
): ParsedMiniAppManifest & { manifest: MiniAppDistributionManifest } {
  const base = parseMiniAppManifest(raw);
  const obj = raw as Record<string, unknown>;
  if (!obj.package || typeof obj.package !== 'object' || Array.isArray(obj.package)) {
    throw new MiniAppError(
      'InvalidArgument',
      'Distribution manifest requires a package descriptor.',
    );
  }
  const pkg = obj.package as Record<string, unknown>;
  const packageUrl = parseHttpsUrl(pkg.url, 'manifest.package.url');
  let manifestOrigin: string;
  let packageOrigin: string;
  try {
    manifestOrigin = new URL(manifestUrl).origin;
    packageOrigin = new URL(packageUrl).origin;
  } catch {
    throw new MiniAppError('InvalidArgument', 'Invalid distribution manifest URL.');
  }
  if (manifestOrigin !== packageOrigin) {
    throw new MiniAppError(
      'InvalidArgument',
      'manifest.package.url must share the same origin as the manifest URL.',
    );
  }
  const sha256 = typeof pkg.sha256 === 'string' ? pkg.sha256.trim().toLowerCase() : '';
  if (!SHA256_HEX_PATTERN.test(sha256)) {
    throw new MiniAppError(
      'InvalidArgument',
      'manifest.package.sha256 must be a 64-character lowercase hex digest.',
    );
  }
  const size = pkg.size;
  if (
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > MINI_APP_LIMITS.maxArchiveBytes
  ) {
    throw new MiniAppError(
      'InvalidArgument',
      `manifest.package.size must be between 1 and ${MINI_APP_LIMITS.maxArchiveBytes} bytes.`,
    );
  }
  const urlCn =
    pkg.urlCn !== undefined ? parseHttpsUrl(pkg.urlCn, 'manifest.package.urlCn') : undefined;
  const iconUrl =
    pkg.iconUrl !== undefined ? parseHttpsUrl(pkg.iconUrl, 'manifest.package.iconUrl') : undefined;

  return {
    ...base,
    manifest: {
      ...base.manifest,
      package: {
        url: packageUrl,
        ...(urlCn ? { urlCn } : {}),
        ...(iconUrl ? { iconUrl } : {}),
        sha256,
        size,
      },
    },
  };
}

export function isMiniAppDataFilename(name: string) {
  return (
    /^[A-Za-z0-9._ -]{1,255}$/.test(name) &&
    name.trim() === name &&
    name !== '.' &&
    !name.includes('..')
  );
}
