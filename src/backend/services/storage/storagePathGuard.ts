const FILE_URI_SCHEME = 'file://';

export type CacheDeletionGuardResult =
  | { ok: true; uri: string }
  | {
      ok: false;
      reason: 'invalid-uri' | 'outside-root' | 'root-target' | 'symlink-escape';
    };

function hasUnsafeTraversal(rawPath: string): boolean {
  if (!rawPath || rawPath.includes('\0') || rawPath.includes('\\')) return true;

  let current = rawPath;
  for (let pass = 0; pass < 2; pass++) {
    const segments = current.split('/');
    for (const segment of segments) {
      if (segment === '.' || segment === '..') return true;
      if (segment.includes('\\') || segment.includes('\0')) return true;
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }

    if (decoded === current) break;
    // Reject encoded path separators that could smuggle traversal across segment boundaries.
    if (decoded.includes('\\') || decoded.includes('\0')) return true;
    const rawSlashCount = current.split('/').length;
    const decodedSlashCount = decoded.split('/').length;
    if (decodedSlashCount !== rawSlashCount) return true;
    current = decoded;
  }

  const finalSegments = current.split('/');
  return finalSegments.some((segment) => segment === '.' || segment === '..');
}

/**
 * Normalizes a local `file://` URI into a canonical form without trailing slashes.
 * Returns `null` for non-`file://` URIs, malformed encodings, backslashes, NUL bytes,
 * or dot / dot-dot path traversal segments.
 */
export function normalizeFileUri(rawUri: string): string | null {
  if (typeof rawUri !== 'string' || !rawUri.startsWith(FILE_URI_SCHEME)) return null;
  const rawPath = rawUri.slice(FILE_URI_SCHEME.length);
  if (!rawPath.startsWith('/')) return null;
  if (hasUnsafeTraversal(rawPath)) return null;

  const collapsed = rawPath.replace(/\/+/g, '/');
  const trimmed = collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
  return `${FILE_URI_SCHEME}${trimmed}`;
}

/** Joins safe path segments beneath a `file://` root without allowing traversal. */
export function joinFileUri(rootUri: string, ...segments: readonly string[]): string | null {
  const base = normalizeFileUri(rootUri);
  if (!base) return null;
  const cleanSegments: string[] = [];
  for (const segment of segments) {
    if (!segment || segment.includes('/') || segment.includes('\\') || segment.includes('\0')) {
      return null;
    }
    if (segment === '.' || segment === '..') return null;
    try {
      const decoded = decodeURIComponent(segment);
      if (
        decoded === '.' ||
        decoded === '..' ||
        decoded.includes('/') ||
        decoded.includes('\\') ||
        decoded.includes('\0')
      ) {
        return null;
      }
    } catch {
      return null;
    }
    cleanSegments.push(segment);
  }
  if (cleanSegments.length === 0) return base;
  const prefix = base === 'file:///' ? 'file://' : base;
  return normalizeFileUri(`${prefix}/${cleanSegments.join('/')}`);
}

/** Checks whether `candidateUri` stays inside `rootUri` (strictly by default). */
export function isUriWithinRoot(
  candidateUri: string,
  rootUri: string,
  options?: { allowEqual?: boolean },
): boolean {
  const candidate = normalizeFileUri(candidateUri);
  const root = normalizeFileUri(rootUri);
  if (!candidate || !root) return false;
  if (candidate === root) return Boolean(options?.allowEqual);
  const prefix = root === 'file:///' ? 'file:///' : `${root}/`;
  return candidate.startsWith(prefix);
}

/**
 * Verifies a cache deletion target is a valid `file://` URI strictly inside `cacheRootUri`,
 * never targets `cacheRootUri` itself, and does not resolve outside `cacheRootUri` via symlink.
 */
export function assertDeletableCacheUri(
  candidateUri: string,
  cacheRootUri: string,
  canonicalCandidateUri?: string | null,
): CacheDeletionGuardResult {
  const root = normalizeFileUri(cacheRootUri);
  const candidate = normalizeFileUri(candidateUri);
  if (!root || !candidate) return { ok: false, reason: 'invalid-uri' };
  if (candidate === root) return { ok: false, reason: 'root-target' };

  const prefix = root === 'file:///' ? 'file:///' : `${root}/`;
  if (!candidate.startsWith(prefix)) return { ok: false, reason: 'outside-root' };

  if (canonicalCandidateUri !== undefined) {
    if (canonicalCandidateUri === null) return { ok: false, reason: 'symlink-escape' };
    const canonical = normalizeFileUri(canonicalCandidateUri);
    if (!canonical || canonical === root || !canonical.startsWith(prefix)) {
      return { ok: false, reason: 'symlink-escape' };
    }
  }

  return { ok: true, uri: candidate };
}

/**
 * Returns true if `candidateUri` matches, contains, or is contained by any active leased URI.
 * Protects both active destination files and their ancestor directories from concurrent deletion.
 */
export function isUriHeldByActiveLease(
  candidateUri: string,
  activeLeasedUris: readonly string[],
): boolean {
  const candidate = normalizeFileUri(candidateUri);
  if (!candidate) return true;
  for (const leasedUri of activeLeasedUris) {
    const leased = normalizeFileUri(leasedUri);
    if (!leased) continue;
    if (
      candidate === leased ||
      leased.startsWith(`${candidate}/`) ||
      candidate.startsWith(`${leased}/`)
    ) {
      return true;
    }
  }
  return false;
}
