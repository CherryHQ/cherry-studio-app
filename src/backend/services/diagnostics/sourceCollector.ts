import { File, FileMode } from 'expo-file-system';

import type { TraceDiagnosticSnapshot } from '@/backend/utils/diagnosticTrace';

import { getNativeDiagnostics } from '../../../../modules/diagnostics';
import { diagnosticDirectory, LOG_NAME, yieldToRuntime } from './diagnosticFiles';
import {
  matchesDiagnosticLogProfile,
  projectDiagnosticLog,
  projectDiagnosticTrace,
} from './diagnosticMetadata';
import type {
  DiagnosticFileSourceKind,
  DiagnosticSourceScope,
  SourceCandidate,
  SourceCollection,
  StagedSource,
} from './types';

const MAX_JSON_LINE_BYTES = 128 * 1024;
const decoder = new TextDecoder();
export type RawLine = { data?: Uint8Array; tooLarge: boolean };

export class SourceChangedError extends Error {
  constructor() {
    super('Diagnostic source changed while it was being exported');
    this.name = 'SourceChangedError';
  }
}

/** Bounded, byte-preserving reader, including the final unterminated line. */
export async function* readRawLines(
  file: File,
  size = file.size,
  signal?: AbortSignal,
): AsyncGenerator<RawLine> {
  const handle = file.open(FileMode.ReadOnly);
  let parts: Uint8Array[] = [];
  let lineBytes = 0;
  let tooLarge = false;
  let remaining = size;
  try {
    while (remaining > 0) {
      signal?.throwIfAborted();
      const chunk = handle.readBytesSync(Math.min(64 * 1024, remaining));
      if (chunk.length === 0) throw new SourceChangedError();
      remaining -= chunk.length;
      let offset = 0;
      while (offset < chunk.length) {
        const newline = chunk.indexOf(0x0a, offset);
        const end = newline === -1 ? chunk.length : newline + 1;
        if (!tooLarge) {
          if (lineBytes + end - offset > MAX_JSON_LINE_BYTES) {
            tooLarge = true;
            parts = [];
            lineBytes = 0;
          } else {
            parts.push(chunk.subarray(offset, end));
            lineBytes += end - offset;
          }
        }
        if (newline !== -1) {
          yield tooLarge
            ? { tooLarge: true }
            : { data: concatenate(parts, lineBytes), tooLarge: false };
          parts = [];
          lineBytes = 0;
          tooLarge = false;
        }
        offset = end;
      }
      await yieldToRuntime();
    }
    if (lineBytes || tooLarge)
      yield tooLarge
        ? { tooLarge: true }
        : { data: concatenate(parts, lineBytes), tooLarge: false };
  } finally {
    handle.close();
  }
}

function concatenate(parts: Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

const ENVIRONMENT_IDENTITY_KEYS = [
  'profileId',
  'profileKind',
  'profileSubjectId',
  'profileIssuerHash',
  'deploymentId',
  'organizationId',
  'accountSubjectId',
  'accountIssuerHash',
] as const;

function isUnattributedRecoveryEnvironment(
  rawEnvironment: unknown,
  projectedEnvironment: { profileId?: string } | undefined,
): boolean {
  if (rawEnvironment === undefined) return true;
  if (!rawEnvironment || typeof rawEnvironment !== 'object' || Array.isArray(rawEnvironment))
    return false;
  const raw = rawEnvironment as Record<string, unknown>;
  // Never treat an environment object rejected by schema projection as unattributed.
  if (projectedEnvironment === undefined && Object.keys(raw).length > 0) return false;
  for (const key of ENVIRONMENT_IDENTITY_KEYS) {
    if (raw[key] !== undefined) return false;
  }
  return projectedEnvironment?.profileId === undefined;
}

/** Project on both inspection and staging; budget the bytes actually exported. */
export function projectDiagnosticLine(
  line: RawLine,
  kind: DiagnosticFileSourceKind,
  scope: DiagnosticSourceScope,
) {
  if (line.tooLarge || !line.data) return 'malformed' as const;
  try {
    const value = JSON.parse(decoder.decode(line.data));
    const record =
      kind === 'logs'
        ? value?.schemaVersion === 1 && value.capture === 'metadata'
          ? projectDiagnosticLog(value)
          : undefined
        : projectDiagnosticTrace(value);
    if (!record) return 'malformed' as const;
    if (
      kind === 'logs' &&
      !matchesDiagnosticLogProfile(record.environment, scope.profileId) &&
      !(
        scope.includeUnattributed &&
        isUnattributedRecoveryEnvironment(value.environment, record.environment)
      )
    )
      return undefined;
    const timestamp =
      'timestamp' in record ? Date.parse(record.timestamp) : (record.endedAt ?? record.startedAt);
    if (timestamp < scope.fromMs || timestamp > scope.toMs) return undefined;
    return { timestamp, data: new TextEncoder().encode(`${JSON.stringify(record)}\n`) };
  } catch {
    return 'malformed' as const;
  }
}

export async function collectDiagnosticSources(
  scope: DiagnosticSourceScope,
  signal?: AbortSignal,
  snapshot?: TraceDiagnosticSnapshot,
): Promise<SourceCollection> {
  const collection: SourceCollection = { logs: [], traces: [], warnings: new Set() };
  const sources: { file: File; name: string; kind: DiagnosticFileSourceKind }[] = [];
  try {
    const root = diagnosticDirectory('logs');
    if (root.exists) {
      for (const file of root.list()) {
        if (file instanceof File && LOG_NAME.test(file.name)) {
          sources.push({ file, name: `logs/${file.name}`, kind: 'logs' });
        }
      }
    }
  } catch {
    collection.warnings.add('source_unreadable');
  }
  if (snapshot) {
    for (const entry of snapshot.files) {
      if (/^\d+-[0-9a-f-]{36}\.jsonl$/.test(entry.name))
        sources.push({ file: new File(entry.uri), name: `traces/${entry.name}`, kind: 'traces' });
    }
  }
  for (const { file, name, kind } of sources) {
    signal?.throwIfAborted();
    try {
      const identity = getNativeDiagnostics().identifyFile(file.uri);
      let eligibleBytes = 0;
      let malformedLineCount = 0;
      let latestAt = 0;
      for await (const line of readRawLines(file, identity.size, signal)) {
        const projected = projectDiagnosticLine(line, kind, scope);
        if (projected === 'malformed') {
          malformedLineCount += 1;
          continue;
        }
        if (!projected) continue;
        eligibleBytes += projected.data.length;
        latestAt = Math.max(latestAt, projected.timestamp);
      }
      if (getNativeDiagnostics().identifyFile(file.uri).fileKey !== identity.fileKey)
        throw new SourceChangedError();
      if (malformedLineCount) collection.warnings.add('malformed_lines');
      if (eligibleBytes)
        collection[kind].push({
          archiveName: name,
          eligibleBytes,
          identity,
          kind,
          latestAt,
          malformedLineCount,
          sourcePath: file.uri,
        });
    } catch (error) {
      signal?.throwIfAborted();
      collection.warnings.add(
        error instanceof SourceChangedError ? 'source_changed' : 'source_unreadable',
      );
    }
  }
  return collection;
}

export function sourceStats(candidates: readonly SourceCandidate[]) {
  return candidates.reduce(
    (stats, candidate) => ({
      bytes: stats.bytes + candidate.eligibleBytes,
      fileCount: stats.fileCount + 1,
      malformedLineCount: stats.malformedLineCount + candidate.malformedLineCount,
    }),
    { bytes: 0, fileCount: 0, malformedLineCount: 0 },
  );
}

export async function stageSourceCandidate(
  candidate: SourceCandidate,
  scope: DiagnosticSourceScope,
  destination: File,
  signal?: AbortSignal,
): Promise<StagedSource> {
  const source = new File(candidate.sourcePath);
  const identity = getNativeDiagnostics().identifyFile(source.uri);
  if (identity.fileKey !== candidate.identity.fileKey) throw new SourceChangedError();
  const same =
    identity.size === candidate.identity.size &&
    identity.modifiedAt === candidate.identity.modifiedAt;
  if (!same && !(candidate.kind === 'logs' && source.size > candidate.identity.size))
    throw new SourceChangedError();
  destination.create({ intermediates: true });
  const writer = destination.open();
  let bytes = 0;
  let malformedLineCount = 0;
  try {
    for await (const line of readRawLines(source, candidate.identity.size, signal)) {
      const projected = projectDiagnosticLine(line, candidate.kind, scope);
      if (projected === 'malformed') {
        malformedLineCount += 1;
        continue;
      }
      if (!projected) continue;
      if (bytes + projected.data.length > candidate.eligibleBytes) throw new SourceChangedError();
      writer.writeBytesSync(projected.data);
      bytes += projected.data.length;
    }
    const finalIdentity = getNativeDiagnostics().identifyFile(source.uri);
    if (
      finalIdentity.fileKey !== candidate.identity.fileKey ||
      bytes !== candidate.eligibleBytes ||
      malformedLineCount !== candidate.malformedLineCount ||
      !(
        (finalIdentity.size === identity.size &&
          finalIdentity.modifiedAt === identity.modifiedAt) ||
        (candidate.kind === 'logs' && finalIdentity.size > identity.size)
      )
    )
      throw new SourceChangedError();
    return {
      archiveName: candidate.archiveName,
      bytes,
      kind: candidate.kind,
      malformedLineCount,
      path: destination.uri,
    };
  } finally {
    writer.close();
  }
}
