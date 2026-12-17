import {
  MINI_APP_FORMAT,
  MINI_APP_FORMAT_VERSION,
  MINI_APP_MAX_ARCHIVE_BYTES,
  MINI_APP_MAX_KV_KEYS,
  MINI_APP_MAX_ROWS_PER_TABLE,
  MINI_APP_MAX_TABLES,
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
  type MiniAppDataSnapshot,
  type MiniAppJsonValue,
  type MiniAppManifest,
  type MiniAppTableRow,
} from './types';
import {
  computeContentHash,
  normalizeMiniAppIcon,
  normalizeMiniAppTone,
  utf8ByteLength,
  validateJsonObject,
  validateJsonValue,
  validateKvKey,
  validateMiniAppDescription,
  validateMiniAppHtml,
  validateMiniAppName,
  validateMiniAppSummary,
  validateRowId,
  validateTableName,
} from './validation';

export type CherryAppArchiveVersion = {
  version: number;
  html: string;
  summary: string;
  createdAt: number;
};

export type CherryAppArchivePayload = {
  format: typeof MINI_APP_FORMAT;
  formatVersion: typeof MINI_APP_FORMAT_VERSION;
  exportedAt: number;
  manifest: MiniAppManifest;
  html: string;
  versions: CherryAppArchiveVersion[];
  data?: MiniAppDataSnapshot;
};

export type CherryAppArchiveV1 = CherryAppArchivePayload & {
  checksum: string;
};

export type EncodeCherryAppArchiveInput = {
  manifest: MiniAppManifest;
  html: string;
  versions?: readonly CherryAppArchiveVersion[];
  data?: MiniAppDataSnapshot;
  exportedAt?: number;
};

export type DecodedCherryAppArchive = {
  manifest: MiniAppManifest;
  html: string;
  versions: CherryAppArchiveVersion[];
  data: MiniAppDataSnapshot;
  exportedAt: number;
};

function computeArchiveChecksum(payload: CherryAppArchivePayload): string {
  return computeContentHash(JSON.stringify(payload));
}

function requireArchiveObject(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MiniAppProtocolError('invalid_archive', message);
  }
  return value as Record<string, unknown>;
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
}

function normalizeManifest(raw: Record<string, unknown>): MiniAppManifest {
  return {
    name: validateMiniAppName(raw.name),
    description: validateMiniAppDescription(raw.description),
    icon: normalizeMiniAppIcon(raw.icon),
    tone: normalizeMiniAppTone(raw.tone),
    pinnedToMore: Boolean(raw.pinnedToMore),
    sourceFilename:
      typeof raw.sourceFilename === 'string' && raw.sourceFilename.trim()
        ? raw.sourceFilename.trim().slice(0, 128)
        : null,
  };
}

function sanitizeArchiveData(raw: unknown, fallbackTimestamp: number): MiniAppDataSnapshot {
  const source = requireArchiveObject(raw, 'Archive data block must be an object.');
  const kv: Record<string, MiniAppJsonValue> = {};
  if (source.kv !== undefined) {
    const entries = Object.entries(
      requireArchiveObject(source.kv, 'Archive kv block must be an object.'),
    );
    if (entries.length > MINI_APP_MAX_KV_KEYS) {
      throw new MiniAppProtocolError('quota_exceeded', 'Archive KV entries exceed quota.');
    }
    for (const [key, value] of entries) {
      kv[validateKvKey(key)] = validateJsonValue(value);
    }
  }
  const tables: Record<string, Omit<MiniAppTableRow, 'table'>[]> = {};
  if (source.tables !== undefined) {
    const tableEntries = Object.entries(
      requireArchiveObject(source.tables, 'Archive tables block must be an object.'),
    );
    if (tableEntries.length > MINI_APP_MAX_TABLES) {
      throw new MiniAppProtocolError('quota_exceeded', 'Archive tables exceed quota.');
    }
    for (const [rawTable, rawRows] of tableEntries) {
      const table = validateTableName(rawTable);
      if (!Array.isArray(rawRows)) {
        throw new MiniAppProtocolError(
          'invalid_archive',
          `Archive table "${table}" must be an array of rows.`,
        );
      }
      if (rawRows.length > MINI_APP_MAX_ROWS_PER_TABLE) {
        throw new MiniAppProtocolError(
          'quota_exceeded',
          `Archive table "${table}" exceeds row quota.`,
        );
      }
      const seenIds = new Set<string>();
      tables[table] = rawRows.map((item) => {
        const record = requireArchiveObject(item, 'Archive table row must be an object.');
        const id = validateRowId(record.id);
        if (seenIds.has(id)) {
          throw new MiniAppProtocolError(
            'invalid_archive',
            `Duplicate row id "${id}" in archive table "${table}".`,
          );
        }
        seenIds.add(id);
        const createdAt = normalizeTimestamp(record.createdAt, fallbackTimestamp);
        return {
          id,
          data: validateJsonObject(record.data),
          createdAt,
          updatedAt: normalizeTimestamp(record.updatedAt, createdAt),
        };
      });
    }
  }
  return { kv, tables };
}

/** Encodes a Mini App (manifest, HTML, bounded versions, and optional data) into a `.cherryapp` JSON string. */
export function encodeCherryAppArchive(input: EncodeCherryAppArchiveInput): string {
  const html = validateMiniAppHtml(input.html);
  const manifest = normalizeManifest(input.manifest as unknown as Record<string, unknown>);
  const exportedAt = normalizeTimestamp(input.exportedAt, Date.now());
  const versions = [...(input.versions ?? [])]
    .sort((left, right) => right.version - left.version)
    .slice(0, MINI_APP_MAX_VERSIONS)
    .map((entry) => ({
      version: Math.max(1, Math.floor(entry.version)),
      html: validateMiniAppHtml(entry.html),
      summary: validateMiniAppSummary(entry.summary),
      createdAt: normalizeTimestamp(entry.createdAt, exportedAt),
    }));
  const payload: CherryAppArchivePayload = {
    format: MINI_APP_FORMAT,
    formatVersion: MINI_APP_FORMAT_VERSION,
    exportedAt,
    manifest,
    html,
    versions,
    ...(input.data ? { data: sanitizeArchiveData(input.data, exportedAt) } : {}),
  };
  const archive: CherryAppArchiveV1 = {
    ...payload,
    checksum: computeArchiveChecksum(payload),
  };
  const serialized = JSON.stringify(archive, null, 2);
  if (utf8ByteLength(serialized) > MINI_APP_MAX_ARCHIVE_BYTES) {
    throw new MiniAppProtocolError(
      'quota_exceeded',
      `Exported .cherryapp archive exceeds the ${MINI_APP_MAX_ARCHIVE_BYTES}-byte limit.`,
    );
  }
  return serialized;
}

/** Validates and decodes a `.cherryapp` archive string, verifying format, integrity checksum, and quotas. */
export function decodeCherryAppArchive(raw: string): DecodedCherryAppArchive {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new MiniAppProtocolError('invalid_archive', 'Archive content is empty.');
  }
  if (utf8ByteLength(raw) > MINI_APP_MAX_ARCHIVE_BYTES) {
    throw new MiniAppProtocolError(
      'quota_exceeded',
      `Archive exceeds the ${MINI_APP_MAX_ARCHIVE_BYTES}-byte limit.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new MiniAppProtocolError('invalid_archive', 'Archive is not valid JSON.');
  }
  const envelope = requireArchiveObject(parsed, 'Archive root must be a JSON object.');
  if (envelope.format !== MINI_APP_FORMAT) {
    throw new MiniAppProtocolError('invalid_archive', 'Unsupported Mini App archive format.');
  }
  if (envelope.formatVersion !== MINI_APP_FORMAT_VERSION) {
    throw new MiniAppProtocolError(
      'invalid_archive',
      `Unsupported Mini App archive version: ${String(envelope.formatVersion)}.`,
    );
  }
  if (typeof envelope.checksum !== 'string' || !envelope.checksum) {
    throw new MiniAppProtocolError('invalid_archive', 'Archive checksum is missing.');
  }
  const { checksum, ...rest } = envelope;
  if (checksum !== computeArchiveChecksum(rest as CherryAppArchivePayload)) {
    throw new MiniAppProtocolError(
      'invalid_archive',
      'Archive checksum mismatch; file may be corrupted or modified.',
    );
  }
  const manifestObj = requireArchiveObject(envelope.manifest, 'Archive manifest is missing.');
  const exportedAt = normalizeTimestamp(envelope.exportedAt, Date.now());
  const manifest = normalizeManifest(manifestObj);
  const html = validateMiniAppHtml(envelope.html);

  const versions: CherryAppArchiveVersion[] = [];
  if (envelope.versions !== undefined) {
    if (!Array.isArray(envelope.versions)) {
      throw new MiniAppProtocolError('invalid_archive', 'Archive versions must be an array.');
    }
    const seenVersions = new Set<number>();
    for (const item of envelope.versions.slice(0, MINI_APP_MAX_VERSIONS)) {
      const entry = requireArchiveObject(item, 'Archive version entry must be an object.');
      const version =
        typeof entry.version === 'number' && Number.isInteger(entry.version) && entry.version > 0
          ? entry.version
          : null;
      if (version === null || seenVersions.has(version)) {
        throw new MiniAppProtocolError(
          'invalid_archive',
          'Archive contains invalid version numbers.',
        );
      }
      seenVersions.add(version);
      versions.push({
        version,
        html: validateMiniAppHtml(entry.html),
        summary: validateMiniAppSummary(entry.summary),
        createdAt: normalizeTimestamp(entry.createdAt, exportedAt),
      });
    }
  }

  return {
    manifest,
    html,
    versions: versions.sort((left, right) => right.version - left.version),
    data:
      envelope.data !== undefined
        ? sanitizeArchiveData(envelope.data, exportedAt)
        : { kv: {}, tables: {} },
    exportedAt,
  };
}
