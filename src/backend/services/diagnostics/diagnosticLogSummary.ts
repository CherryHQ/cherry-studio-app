import { File } from 'expo-file-system';

import type { DiagnosticFeedbackContext } from '@/shared/contracts/diagnostics';
import { DiagnosticLogsSchema, type DiagnosticLogs } from '@/shared/contracts/diagnosticSession';
import { flushLogWriter } from '@/shared/core/logger/LoggerService';
import { getActiveProfile } from '@/shared/data/activeProfile';

import { diagnosticDirectory, LOG_NAME } from './diagnosticFiles';
import { matchesDiagnosticLogProfile, projectDiagnosticLog } from './diagnosticMetadata';

const MAX_LOG_SUMMARY_RECORDS = 12;
// Match diagnosticAgent.json limits.toolResultBytes so newest records fit instead of dropping all logs.
const MAX_LOG_SUMMARY_BYTES = 8192;
const encoder = new TextEncoder();

/** Bounded metadata tails only; arbitrary log strings never enter the AI context. */
export async function readDiagnosticLogSummary(
  context: DiagnosticFeedbackContext | undefined,
  signal: AbortSignal,
): Promise<DiagnosticLogs> {
  signal.throwIfAborted();
  const profileId = getActiveProfile().id;
  flushLogWriter();
  const directory = diagnosticDirectory('logs');
  if (!directory.exists) return [];
  const files = directory
    .list()
    .filter((file): file is File => file instanceof File && LOG_NAME.test(file.name))
    .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0))
    .slice(0, 2);
  const records: DiagnosticLogs = [];
  let serializedBytes = 2; // "[]"
  const since = Date.now() - 24 * 60 * 60 * 1000;
  for (const file of files) {
    signal.throwIfAborted();
    const handle = file.open();
    try {
      const size = handle.size ?? 0;
      const offset = Math.max(0, size - 32768);
      handle.offset = offset;
      const lines = new TextDecoder()
        .decode(handle.readBytesSync(Math.min(size, 32768)))
        .split('\n');
      if (offset) lines.shift();
      for (const line of lines.toReversed()) {
        if (!line.trim()) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          /* A partial or malformed line is not diagnostic evidence. */
          continue;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        const candidate = parsed as Record<string, unknown>;
        if (candidate.schemaVersion !== 1 || candidate.capture !== 'metadata') continue;
        const projected = projectDiagnosticLog(candidate);
        if (!projected || !matchesDiagnosticLogProfile(projected.environment, profileId)) continue;
        if (projected.level === 'info') continue;
        const { environment: _environment, ...summary } = projected;
        const safe = DiagnosticLogsSchema.element.parse(summary);
        if (Date.parse(safe.timestamp) < since) continue;
        if (
          context?.providerId &&
          safe.facts.providerId &&
          safe.facts.providerId !== context.providerId
        )
          continue;
        const entryBytes = encoder.encode(JSON.stringify(safe)).byteLength;
        const nextBytes = serializedBytes + entryBytes + (records.length > 0 ? 1 : 0);
        if (nextBytes > MAX_LOG_SUMMARY_BYTES) {
          if (records.length > 0) return records;
          continue;
        }
        records.push(safe);
        serializedBytes = nextBytes;
        if (records.length === MAX_LOG_SUMMARY_RECORDS) return records;
      }
    } finally {
      handle.close();
    }
  }
  return records;
}
