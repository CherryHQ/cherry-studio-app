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
const STARTUP_INFO_FLUSH_DELAY_MS = 5_000;

type PendingBatch = { day: string; parts: Uint8Array[]; size: number };

/** Warning/error and allowlisted lifecycle metadata, independent of database or host startup. */
export function createDiagnosticLogWriter(): LogWriter {
  const directory = diagnosticDirectory('logs');
  const encoder = new TextEncoder();
  let currentDay = '';
  let shard = 0;
  let historyBytes = 0;
  const pending: PendingBatch[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deferringStartupInfo = true;
  const startupDeadline = Date.now() + STARTUP_INFO_FLUSH_DELAY_MS;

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
    const now = Date.now();
    while (pending.length) {
      const { day, parts, size } = pending[0]!;
      if (day !== currentDay) {
        directory.create({ intermediates: true, idempotent: true });
        shard = prune(now, day);
        currentDay = day;
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const part of parts) {
        bytes.set(part, offset);
        offset += part.length;
      }
      let file = new File(directory, `app-error.${day}.log${shard ? `.${shard}` : ''}`);
      if (file.exists && file.size + bytes.length > MAX_FILE_BYTES) {
        file = new File(directory, `app-error.${day}.log.${++shard}`);
      }
      appendBytes(file, bytes);
      historyBytes += bytes.length;
      // Clear committed records before pruning, which can fail independently of the append.
      pending.shift();
      if (historyBytes > MAX_HISTORY_BYTES) prune(now);
    }
  }

  const aggregate = createDiagnosticLogAggregator((safe) => {
    if (Date.parse(safe.timestamp) < Date.now() - MAX_AGE_MS) return;
    const day = safe.timestamp.slice(0, 10);
    const bytes = encoder.encode(`${JSON.stringify(safe)}\n`);
    const startupReady =
      safe.module === 'Startup' && safe.facts.operation === 'startup.chat_input.ready';
    if (deferringStartupInfo && startupReady) {
      deferringStartupInfo = false;
      clearTimeout(timer);
      timer = undefined;
    }
    let batch = pending.at(-1);
    if (!batch || batch.day !== day || batch.size + bytes.length > MAX_PENDING_BYTES) {
      if (batch && !deferringStartupInfo && !startupReady) flushPending();
      batch = { day, parts: [], size: 0 };
      pending.push(batch);
    }
    batch.parts.push(bytes);
    batch.size += bytes.length;

    // Preserve lifecycle events without opening and closing a file at each milestone.
    // Errors still persist synchronously, including any preceding startup context.
    if (safe.level !== 'info') {
      try {
        flushPending();
      } catch (error) {
        // The aggregator owns retries for error summaries; do not also retain their bytes.
        if (pending.at(-1) === batch) {
          batch.parts.pop();
          batch.size -= bytes.length;
          if (!batch.size) pending.pop();
        }
        throw error;
      }
    } else {
      timer ??= setTimeout(
        () => {
          deferringStartupInfo = false;
          try {
            flushPending();
          } catch {
            // Keep the bounded batch for the next event or explicit flush; never log recursively.
          }
        },
        deferringStartupInfo ? Math.max(0, startupDeadline - Date.now()) : INFO_FLUSH_DELAY_MS,
      );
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
