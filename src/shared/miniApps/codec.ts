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

/** Encodes a Mini App (manifest, HTML, bounded versions, and optional data) into a `.cherryapp` JSON string. */
export function encodeCherryAppArchive(input: EncodeCherryAppArchiveInput): string {
  const html = validateMiniAppHtml(input.html);
  const manifest: MiniAppManifest = {
    name: validateMiniAppName(input.manifest.name),
    description: validateMiniAppDescription(input.manifest.description),
    icon: normalizeMiniAppIcon(input.manifest.icon),
    tone: normalizeMiniAppTone(input.manifest.tone),
    pinnedToMore: Boolean(input.manifest.pinnedToMore),
    sourceFilename:
      typeof input.manifest.sourceFilename === 'string' && input.manifest.sourceFilename.trim()
        ? input.manifest.sourceFilename.trim().slice(0, 128)
        : null,
  };
  const exportedAt =
    typeof input.exportedAt === 'number' && Number.isFinite(input.exportedAt)
      ? Math.floor(input.exportedAt)
      : Date.now();
  const versions = [...(input.versions ?? [])]
    .sort((left, right) => right.version - left.version)
    .slice(0, MINI_APP_MAX_VERSIONS)
    .map((entry) => ({
      version: Math.max(1, Math.floor(entry.version)),
      html: validateMiniAppHtml(entry.html),
      summary: validateMiniAppSummary(entry.summary),
      createdAt: Number.isFinite(entry.createdAt) ? Math.floor(entry.createdAt) : exportedAt,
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

function sanitizeArchiveData(raw: unknown, fallbackTimestamp: number): MiniAppDataSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MiniAppProtocolError('invalid_archive', 'Archive data block must be an object.');
  }
  const source = raw as { kv?: unknown; tables?: unknown };
  const kv: Record<string, MiniAppJsonValue> = {};
  if (source.kv !== undefined) {
    if (!source.kv || typeof source.kv !== 'object' || Array.isArray(source.kv)) {
      throw new MiniAppProtocolError('invalid_archive', 'Archive kv block must be an object.');
    }
    const entries = Object.entries(source.kv as Record<string, unknown>);
    if (entries.length > MINI_APP_MAX_KV_KEYS) {
      throw new MiniAppProtocolError('quota_exceeded', 'Archive KV entries exceed quota.');
    }
    for (const [key, value] of entries) {
      kv[validateKvKey(key)] = validateJsonValue(value);
    }
  }
  const tables: Record<string, Omit<MiniAppTableRow, 'table'>[]> = {};
  if (source.tables !== undefined) {
    if (!source.tables || typeof source.tables !== 'object' || Array.isArray(source.tables)) {
      throw new MiniAppProtocolError('invalid_archive', 'Archive tables block must be an object.');
    }
    const tableEntries = Object.entries(source.tables as Record<string, unknown>);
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
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new MiniAppProtocolError('invalid_archive', 'Archive table row must be an object.');
        }
        const record = item as {
          id?: unknown;
          data?: unknown;
          createdAt?: unknown;
          updatedAt?: unknown;
        };
        const id = validateRowId(record.id);
        if (seenIds.has(id)) {
          throw new MiniAppProtocolError(
            'invalid_archive',
            `Duplicate row id "${id}" in archive table "${table}".`,
          );
        }
        seenIds.add(id);
        const createdAt =
          typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
            ? Math.floor(record.createdAt)
            : fallbackTimestamp;
        const updatedAt =
          typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
            ? Math.floor(record.updatedAt)
            : createdAt;
        return {
          id,
          data: validateJsonObject(record.data),
          createdAt,
          updatedAt,
        };
      });
    }
  }
  return { kv, tables };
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
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MiniAppProtocolError('invalid_archive', 'Archive root must be a JSON object.');
  }
  const envelope = parsed as Record<string, unknown>;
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
  const expectedChecksum = computeArchiveChecksum(rest as CherryAppArchivePayload);
  if (checksum !== expectedChecksum) {
    throw new MiniAppProtocolError(
      'invalid_archive',
      'Archive checksum mismatch; file may be corrupted or modified.',
    );
  }
  const rawManifest = envelope.manifest;
  if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
    throw new MiniAppProtocolError('invalid_archive', 'Archive manifest is missing.');
  }
  const manifestObj = rawManifest as Record<string, unknown>;
  const exportedAt =
    typeof envelope.exportedAt === 'number' && Number.isFinite(envelope.exportedAt)
      ? Math.floor(envelope.exportedAt)
      : Date.now();
  const manifest: MiniAppManifest = {
    name: validateMiniAppName(manifestObj.name),
    description: validateMiniAppDescription(manifestObj.description),
    icon: normalizeMiniAppIcon(manifestObj.icon),
    tone: normalizeMiniAppTone(manifestObj.tone),
    pinnedToMore: Boolean(manifestObj.pinnedToMore),
    sourceFilename:
      typeof manifestObj.sourceFilename === 'string' && manifestObj.sourceFilename.trim()
        ? manifestObj.sourceFilename.trim().slice(0, 128)
        : null,
  };
  const html = validateMiniAppHtml(envelope.html);
  const rawVersions = envelope.versions;
  const versions: CherryAppArchiveVersion[] = [];
  if (rawVersions !== undefined) {
    if (!Array.isArray(rawVersions)) {
      throw new MiniAppProtocolError('invalid_archive', 'Archive versions must be an array.');
    }
    const seenVersions = new Set<number>();
    for (const item of rawVersions.slice(0, MINI_APP_MAX_VERSIONS)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new MiniAppProtocolError(
          'invalid_archive',
          'Archive version entry must be an object.',
        );
      }
      const entry = item as Record<string, unknown>;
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
        createdAt:
          typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)
            ? Math.floor(entry.createdAt)
            : exportedAt,
      });
    }
  }
  const data =
    envelope.data !== undefined
      ? sanitizeArchiveData(envelope.data, exportedAt)
      : { kv: {}, tables: {} };
  return {
    manifest,
    html,
    versions: versions.sort((left, right) => right.version - left.version),
    data,
    exportedAt,
  };
}
