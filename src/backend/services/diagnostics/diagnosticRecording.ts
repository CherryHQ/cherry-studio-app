import { File } from 'expo-file-system';

import { readDiagnosticContext } from '@/backend/utils/diagnosticContext';
import type { LogRecord, LogWriter } from '@/shared/core/logger/LoggerService';

import { appendBytes, diagnosticDirectory, LOG_NAME } from './diagnosticFiles';
import { createDiagnosticLogAggregator } from './diagnosticLogAggregation';
import { projectDiagnosticLog } from './diagnosticMetadata';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_HISTORY_BYTES = 20 * MAX_FILE_BYTES;
const MAX_AGE_MS = 7 * 86400000;
const MAX_PENDING_BYTES = 64 * 1024;
const INFO_FLUSH_DELAY_MS = 100;

/** Warning/error and allowlisted lifecycle metadata, independent of database or host startup. */
export function createDiagnosticLogWriter(): LogWriter {
  const directory = diagnosticDirectory('logs');
  const encoder = new TextEncoder();
  let currentDay = '';
  let shard = 0;
  let historyBytes = 0;
  const pendingParts: Uint8Array[] = [];
  let pendingDay = '';
  let pendingBytes = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function prune(now: number, day?: string) {
    historyBytes = 0;
    let latestShard = 0;
    const files = directory
      .list()
      .filter((entry): entry is File => entry instanceof File && LOG_NAME.test(entry.name));
    files.sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
    for (const file of files) {
      if (
        (file.modificationTime ?? 0) < now - MAX_AGE_MS ||
        historyBytes + file.size > MAX_HISTORY_BYTES
      )
        file.delete();
      else {
        historyBytes += file.size;
        if (day) {
          const match = LOG_NAME.exec(file.name);
          if (match?.[1] === day) latestShard = Math.max(latestShard, Number(match[2] ?? 0));
        }
      }
    }
    return latestShard;
  }

  function flushPending() {
    clearTimeout(timer);
    timer = undefined;
    if (!pendingBytes) return;
    const now = Date.now();
    if (pendingDay !== currentDay) {
      directory.create({ intermediates: true, idempotent: true });
      shard = prune(now, pendingDay);
      currentDay = pendingDay;
    }
    const bytes = new Uint8Array(pendingBytes);
    let offset = 0;
    for (const part of pendingParts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    let file = new File(directory, `app-error.${currentDay}.log${shard ? `.${shard}` : ''}`);
    if (file.exists && file.size + bytes.length > MAX_FILE_BYTES) {
      file = new File(directory, `app-error.${currentDay}.log.${++shard}`);
    }
    appendBytes(file, bytes);
    historyBytes += bytes.length;
    // Clear committed records before pruning, which can fail independently of the append.
    pendingParts.length = 0;
    pendingBytes = 0;
    if (historyBytes > MAX_HISTORY_BYTES) prune(now);
  }

  const aggregate = createDiagnosticLogAggregator((safe) => {
    if (Date.parse(safe.timestamp) < Date.now() - MAX_AGE_MS) return;
    const day = safe.timestamp.slice(0, 10);
    const bytes = encoder.encode(`${JSON.stringify(safe)}\n`);
    if (bytes.length > MAX_PENDING_BYTES)
      throw new Error('Diagnostic log record exceeds the pending byte limit');
    if (pendingBytes && (day !== pendingDay || pendingBytes + bytes.length > MAX_PENDING_BYTES)) {
      flushPending();
    }
    pendingDay = day;
    pendingParts.push(bytes);
    pendingBytes += bytes.length;

    // Errors still persist synchronously, including any preceding lifecycle events.
    if (safe.level !== 'info') {
      try {
        flushPending();
      } catch (error) {
        // The aggregator owns retries for error summaries; do not also retain their bytes.
        if (pendingParts.at(-1) === bytes) {
          pendingParts.pop();
          pendingBytes -= bytes.length;
        }
        throw error;
      }
    } else {
      timer ??= setTimeout(() => {
        try {
          flushPending();
        } catch {
          // Keep the bounded batch for the next event or explicit flush; never log recursively.
        }
      }, INFO_FLUSH_DELAY_MS);
    }
  });
  return Object.assign(
    (record: LogRecord) => {
      const safe = projectDiagnosticLog(record);
      if (safe) aggregate({ ...safe, environment: readDiagnosticContext() });
    },
    {
      flush: () => {
        aggregate.flush();
        flushPending();
      },
    },
  );
}
