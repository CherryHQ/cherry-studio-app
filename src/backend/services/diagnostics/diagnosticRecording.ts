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
const MAX_DEFERRED_BOOT_RECORDS = 64;

export type DiagnosticLogStorageStats = {
  scope: 'runtime';
  writeFailures: number;
  droppedRecords: number;
};

export type DiagnosticLogWriter = LogWriter & {
  commitDeferredProfile?: () => void;
  getStorageStats: () => DiagnosticLogStorageStats;
};

let activeStorageStatsReader: (() => DiagnosticLogStorageStats) | undefined;

export function getDiagnosticLogStorageStats(): DiagnosticLogStorageStats {
  return (
    activeStorageStatsReader?.() ?? {
      scope: 'runtime',
      writeFailures: 0,
      droppedRecords: 0,
    }
  );
}

type ProjectedLog = NonNullable<ReturnType<typeof projectDiagnosticLog>>;

/** Warning/error and allowlisted lifecycle metadata, independent of database or host startup. */
export function createDiagnosticLogWriter(options?: {
  deferUntilProfile?: boolean;
}): DiagnosticLogWriter {
  const directory = diagnosticDirectory('logs');
  const encoder = new TextEncoder();
  let currentDay = '';
  let shard = 0;
  let historyBytes = 0;
  const pendingParts: Uint8Array[] = [];
  let pendingDay = '';
  let pendingBytes = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writeFailures = 0;
  let droppedRecords = 0;
  let deferringUntilProfile = options?.deferUntilProfile === true;
  const deferredBootRecords: ProjectedLog[] = [];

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
    const bytes = new Uint8Array(pendingBytes);
    let offset = 0;
    for (const part of pendingParts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    try {
      if (pendingDay !== currentDay) {
        directory.create({ intermediates: true, idempotent: true });
        shard = prune(now, pendingDay);
        currentDay = pendingDay;
      }
      let file = new File(directory, `app-error.${currentDay}.log${shard ? `.${shard}` : ''}`);
      if (file.exists && file.size + bytes.length > MAX_FILE_BYTES) {
        file = new File(directory, `app-error.${currentDay}.log.${++shard}`);
      }
      appendBytes(file, bytes);
    } catch (error) {
      writeFailures += 1;
      throw error;
    }
    historyBytes += bytes.length;
    // Clear committed records before pruning, which can fail independently of the append.
    pendingParts.length = 0;
    pendingBytes = 0;
    if (historyBytes > MAX_HISTORY_BYTES) {
      try {
        prune(now);
      } catch {
        // Post-append retention cleanup failure must never fail or trigger retry of a committed write.
      }
    }
  }

  const aggregate = createDiagnosticLogAggregator((safe) => {
    if (Date.parse(safe.timestamp) < Date.now() - MAX_AGE_MS) {
      droppedRecords += 1;
      return;
    }
    const day = safe.timestamp.slice(0, 10);
    const bytes = encoder.encode(`${JSON.stringify(safe)}\n`);
    if (bytes.length > MAX_PENDING_BYTES) {
      droppedRecords += 1;
      throw new Error('Diagnostic log record exceeds the pending byte limit');
    }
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
          if (!safe.repetition) droppedRecords += 1;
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

  function drainDeferredBootRecords(profileContext?: ReturnType<typeof readDiagnosticContext>) {
    deferringUntilProfile = false;
    if (!deferredBootRecords.length) return;
    const buffered = deferredBootRecords.splice(0, deferredBootRecords.length);
    for (const item of buffered) {
      const environment = profileContext?.profileId
        ? {
            ...item.environment,
            profileId: profileContext.profileId,
            profileKind: profileContext.profileKind,
            profileSubjectId: profileContext.profileSubjectId,
            deploymentId: profileContext.deploymentId,
            organizationId: profileContext.organizationId,
            profileIssuerHash: profileContext.profileIssuerHash,
          }
        : item.environment;
      const beforeDrops = droppedRecords;
      try {
        aggregate({ ...item, environment });
      } catch {
        // Isolate a failing buffered record so remaining records and any triggering fatal/error still persist.
        if (droppedRecords === beforeDrops) droppedRecords += 1;
      }
    }
  }

  const getStorageStats = (): DiagnosticLogStorageStats => ({
    scope: 'runtime',
    writeFailures,
    droppedRecords,
  });
  activeStorageStatsReader = getStorageStats;

  return Object.assign(
    (record: LogRecord) => {
      const safe = projectDiagnosticLog(record);
      if (!safe) return;
      const environment = readDiagnosticContext();
      if (deferringUntilProfile) {
        if (environment?.profileId) {
          drainDeferredBootRecords(environment);
        } else if (safe.level === 'error' || safe.facts.isFatal === true) {
          // Pre-profile errors and fatal crashes must never wait for profile selection.
          drainDeferredBootRecords(environment);
        } else {
          if (deferredBootRecords.length >= MAX_DEFERRED_BOOT_RECORDS) {
            deferredBootRecords.shift();
            droppedRecords += 1;
          }
          deferredBootRecords.push({ ...safe, environment });
          return;
        }
      }
      aggregate({ ...safe, environment });
    },
    {
      commitDeferredProfile: () => {
        const environment = readDiagnosticContext();
        if (environment?.profileId) drainDeferredBootRecords(environment);
      },
      flush: () => {
        if (deferringUntilProfile) {
          drainDeferredBootRecords(readDiagnosticContext());
        }
        aggregate.flush();
        flushPending();
      },
      getStorageStats,
    },
  );
}
