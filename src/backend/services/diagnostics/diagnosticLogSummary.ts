import { File } from 'expo-file-system';

import type { DiagnosticFeedbackContext } from '@/shared/contracts/diagnostics';
import { DiagnosticLogsSchema, type DiagnosticLogs } from '@/shared/contracts/diagnosticSession';
import { flushLogWriter } from '@/shared/core/logger/LoggerService';
import { getActiveProfile } from '@/shared/data/activeProfile';

import { diagnosticDirectory, LOG_NAME } from './diagnosticFiles';
import { matchesDiagnosticLogProfile, projectDiagnosticLog } from './diagnosticMetadata';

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
        const projected = projectDiagnosticLog(parsed as Record<string, unknown>);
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
        records.push(safe);
        if (records.length === 12) return records;
      }
    } finally {
      handle.close();
    }
  }
  return records;
}
