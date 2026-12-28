import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { DbService } from '@/backend/data/db/DbService';
import { readDiagnosticPluginState } from '@/backend/data/services/diagnosticPluginState';
import { readDiagnosticContext } from '@/backend/utils/diagnosticContext';
import {
  cleanupDiagnosticTemporaryDirectories,
  createDiagnosticTemporaryDirectory,
} from '@/backend/utils/diagnosticTemporaryFiles';
import {
  traceErrorAttributes,
  type TraceDiagnosticSnapshot,
} from '@/backend/utils/diagnosticTrace';
import { AiFailureReasonSchema } from '@/shared/contracts/aiFailure';
import {
  DiagnosticError,
  DiagnosticReportInputSchema,
  DIAGNOSTIC_SOURCE_LIMIT_BYTES,
  DIAGNOSTIC_SCREENSHOT_DIRECTORY,
  DIAGNOSTIC_SCREENSHOT_MAX_BYTES,
  diagnosticReportDescription,
  type DiagnosticsModule,
  type DiagnosticReportInput,
  type DiagnosticUploadResult,
} from '@/shared/contracts/diagnostics';
import { flushLogWriter, loggerService } from '@/shared/core/logger/LoggerService';
import { getActiveProfile } from '@/shared/data/activeProfile';
import { diagnosticErrorCode, diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import { getNativeDiagnostics } from '../../../../modules/diagnostics';
import { CherryDiagnosticUploadClient } from './CherryDiagnosticUploadClient';
import { getDiagnosticLogStorageStats } from './diagnosticRecording';
import { getDiagnosticReportStatus } from './diagnosticReportStatus';
import {
  collectDiagnosticSources,
  SourceChangedError,
  sourceStats,
  stageSourceCandidate,
} from './sourceCollector';
import { selectBundleSources } from './sourceSelection';
import { collectDiagnosticStorageSummary, collectDiagnosticSystemInfo } from './systemInfo';
import type {
  DiagnosticRuntimeSummary,
  DiagnosticSourceScope,
  DiagnosticWarning,
  StagedSource,
} from './types';
import { writeBundleZip } from './writeBundleZip';

const logger = loggerService.withContext('DiagnosticBundleService');
// Feedback always submits the last 24 hours of logs and traces; there is no range selector.
const RANGE_DURATION_MS = 86400000;
const SCREENSHOT_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/;
// Native DiagnosticsModule owns one foreground upload slot and global cancelOperations().
// Serialize standard and DB-free recovery uploads under a single process-wide lock.
let activeUploadOwner: symbol | null = null;

async function runExclusiveDiagnosticUpload<T>(
  owner: symbol,
  action: () => Promise<T>,
): Promise<T | { status: 'busy' }> {
  if (activeUploadOwner !== null) return { status: 'busy' };
  activeUploadOwner = owner;
  try {
    return await action();
  } finally {
    if (activeUploadOwner === owner) activeUploadOwner = null;
  }
}

function cleanupExpiredFeedbackScreenshots(now = Date.now()): void {
  const directory = new Directory(Paths.cache, DIAGNOSTIC_SCREENSHOT_DIRECTORY);
  if (!directory.exists) return;
  for (const entry of directory.list()) {
    if (
      entry instanceof File &&
      SCREENSHOT_NAME.test(entry.name) &&
      typeof entry.modificationTime === 'number' &&
      entry.modificationTime > 0 &&
      entry.modificationTime < now - RANGE_DURATION_MS
    ) {
      try {
        entry.delete();
      } catch {
        // Leave locked or vanished files for the next initialization pass.
      }
    }
  }
}

function disposeSnapshot(snapshot: TraceDiagnosticSnapshot | undefined) {
  try {
    snapshot?.dispose();
  } catch {
    logger.warn('Failed to clean diagnostic snapshot');
  }
}
function cleanup(directory: Directory): void {
  try {
    if (directory.exists) directory.delete();
  } catch {
    logger.warn('Failed to clean diagnostic temporary files');
  }
}

type BuildBundleOptions = {
  input: DiagnosticReportInput;
  signal: AbortSignal;
  database?: DbService;
  traces?: { createDiagnosticSnapshot(): Promise<TraceDiagnosticSnapshot> };
  runtimeSummary?: () => DiagnosticRuntimeSummary | undefined;
  recoveryMode?: boolean;
};

async function buildDiagnosticBundle({
  input,
  signal,
  database,
  traces,
  runtimeSummary,
  recoveryMode = false,
}: BuildBundleOptions) {
  const bundleId = randomUUID();
  let tempRoot: Directory | undefined;
  let snapshot: TraceDiagnosticSnapshot | undefined;
  try {
    signal.throwIfAborted();
    // Flush buffered logs and repeat summaries BEFORE locking scope.toMs or awaiting async I/O.
    flushLogWriter();
    const now = Date.now();
    const diagnosticContext = readDiagnosticContext();
    const scope: DiagnosticSourceScope = {
      fromMs: now - RANGE_DURATION_MS,
      toMs: now,
      // In recovery mode before profile selection, stay unattributed-only; never fall back to 'local'.
      profileId: recoveryMode ? diagnosticContext?.profileId : getActiveProfile().id,
      ...(recoveryMode ? { includeUnattributed: true } : {}),
    };
    const submissionContext = {
      capturedAt: new Date(now).toISOString(),
      ...diagnosticContext,
    };
    tempRoot = createDiagnosticTemporaryDirectory(bundleId);
    // Adopt the selected screenshot before asynchronous collection. Only opaque IDs
    // from our capture directory are accepted, never arbitrary file paths.
    let screenshot: File | undefined;
    if (input.screenshotId) {
      const source = new File(
        Paths.cache,
        DIAGNOSTIC_SCREENSHOT_DIRECTORY,
        `${input.screenshotId}.png`,
      );
      if (!source.exists || source.size <= 0 || source.size > DIAGNOSTIC_SCREENSHOT_MAX_BYTES)
        throw new Error('Invalid feedback screenshot');
      screenshot = new File(tempRoot, 'screenshot.png');
      await source.copy(screenshot);
    }
    const fileName = `cherry-studio-diagnostics-${new Date(now).toISOString().replace(/[:.]/g, '-')}-${bundleId}.zip`;
    const destination = new File(tempRoot, fileName);

    const warnings = new Set<DiagnosticWarning>();
    if (recoveryMode) warnings.add('recovery_mode');
    if (traces) {
      try {
        snapshot = await traces.createDiagnosticSnapshot();
      } catch {
        warnings.add('trace_snapshot_failed');
      }
    }
    const collection = await collectDiagnosticSources(scope, signal, snapshot);
    for (const warning of warnings) collection.warnings.add(warning);
    if (
      snapshot &&
      (snapshot.metadata.diagnostics.droppedRecords || snapshot.metadata.diagnostics.writeFailures)
    ) {
      collection.warnings.add('trace_records_lost');
    }
    const logStorage = getDiagnosticLogStorageStats();
    if (logStorage.writeFailures > 0 || logStorage.droppedRecords > 0) {
      collection.warnings.add('log_records_lost');
    }

    const { selectedFiles, omittedFiles } = selectBundleSources([
      ...collection.logs,
      ...collection.traces,
    ]);
    if (omittedFiles.length) collection.warnings.add('size_limit_reached');
    const staged: StagedSource[] = [];
    const omitted = [...omittedFiles];
    for (const [index, candidate] of selectedFiles.entries()) {
      try {
        staged.push(
          await stageSourceCandidate(
            candidate,
            scope,
            new File(tempRoot, `source-${index}.jsonl`),
            signal,
          ),
        );
      } catch (error) {
        signal.throwIfAborted();
        omitted.push(candidate);
        collection.warnings.add(
          error instanceof SourceChangedError ? 'source_changed' : 'source_unreadable',
        );
      }
    }
    let plugins;
    if (database) {
      try {
        const state = await readDiagnosticPluginState(database, signal);
        if (state.truncated) collection.warnings.add('plugin_snapshot_truncated');
        plugins = {
          capturedAt: new Date().toISOString(),
          truncated: state.truncated,
          connections: state.connections.map((connection) => ({
            serverId: diagnosticIdentifier(connection.serverId),
            origin: connection.origin,
            pluginId: diagnosticIdentifier(connection.pluginId),
            enabled: connection.enabled,
            authMethod: diagnosticIdentifier(connection.authMethod),
            disabledToolCount: connection.disabledToolCount,
          })),
        };
      } catch {
        signal.throwIfAborted();
        collection.warnings.add('plugin_snapshot_failed');
      }
    }
    const system = collectDiagnosticSystemInfo(collection.warnings);
    const storage = collectDiagnosticStorageSummary();
    let runtimeInfo: DiagnosticRuntimeSummary | undefined;
    try {
      runtimeInfo = runtimeSummary?.();
    } catch {
      // Optional runtime summaries must never block diagnostic collection.
    }
    const sourceSummary = (kind: 'logs' | 'traces') => ({
      included: staged
        .filter((source) => source.kind === kind)
        .reduce(
          (stats, source) => ({
            bytes: stats.bytes + source.bytes,
            fileCount: stats.fileCount + 1,
            malformedLineCount: stats.malformedLineCount + source.malformedLineCount,
          }),
          { bytes: 0, fileCount: 0, malformedLineCount: 0 },
        ),
      omitted: sourceStats(omitted.filter((source) => source.kind === kind)),
    });
    const manifest = {
      schemaVersion: 2,
      bundleId,
      createdAt: new Date(scope.toMs).toISOString(),
      range: {
        from: new Date(scope.fromMs).toISOString(),
        to: new Date(scope.toMs).toISOString(),
      },
      privacy: {
        capture: 'metadata',
        containsUnredactedData: !recoveryMode,
        publiclyShareable: false,
        uploadedAutomatically: true,
      },
      selection: {
        includeChatRecords: false,
        includeLogs: true,
        includeSystemInformation: true,
        includeTraces: Boolean(traces),
        persistedTracesOnly: true,
      },
      sourceLimitBytes: DIAGNOSTIC_SOURCE_LIMIT_BYTES,
      feedback: { file: 'feedback.txt', source: recoveryMode ? 'app' : 'user', ...input.feedback },
      ...(input.context ? { incident: { source: 'app', ...input.context } } : {}),
      ...(input.diagnosis ? { diagnosis: input.diagnosis } : {}),
      ...(screenshot
        ? { screenshot: { file: 'screenshot.png', source: 'user', bytes: screenshot.size } }
        : {}),
      system,
      storage,
      logStorage,
      ...(runtimeInfo?.networkRouting ? { networkRouting: runtimeInfo.networkRouting } : {}),
      ...(runtimeInfo?.cloud ? { cloud: runtimeInfo.cloud } : {}),
      submissionContext,
      plugins,
      // Retain empty Desktop schema-v2 fields; no crash or conversation sources are read.
      crashDumps: { files: [], mode: 'inventory_only', totalBytes: 0 },
      scan: { status: 'skipped' },
      trace: snapshot ? { format: 'mobile-trace-v1', ...snapshot.metadata } : undefined,
      sources: {
        chatRecords: {
          included: { bytes: 0, messageCount: 0, recordCount: 0 },
          omitted: { bytes: 0, messageCount: 0, recordCount: 0 },
        },
        logs: sourceSummary('logs'),
        traces: sourceSummary('traces'),
      },
      warnings: [...collection.warnings].sort(),
    };
    await writeBundleZip(
      destination,
      [
        { name: 'diagnostics.json', content: `${JSON.stringify(manifest, null, 2)}\n` },
        { name: 'feedback.txt', content: diagnosticReportDescription(input) },
      ],
      [...staged, ...(screenshot ? [{ archiveName: 'screenshot.png', path: screenshot.uri }] : [])],
      signal,
    );
    for (const entry of tempRoot.list()) if (entry.uri !== destination.uri) entry.delete();
    return { bundle: { fileName, filePath: destination.uri }, tempRoot };
  } catch (cause) {
    if (tempRoot) cleanup(tempRoot);
    throw new DiagnosticError('BUNDLE_BUILD_FAILED', { cause });
  } finally {
    disposeSnapshot(snapshot);
  }
}

function buildRecoveryErrorContext(error: Error | undefined) {
  if (!error) return undefined;
  const attributes = traceErrorAttributes(error);
  const code =
    diagnosticErrorCode(attributes['error.code']) ??
    diagnosticErrorCode(attributes['error.source.code']) ??
    diagnosticErrorCode(attributes['error.type']);
  const sourceCode = diagnosticErrorCode(attributes['error.source.code']);
  const reasonParsed = AiFailureReasonSchema.safeParse(attributes['error.product_reason']);
  const rawStatus = attributes['http.status_code'];
  const statusCode =
    typeof rawStatus === 'number' &&
    Number.isInteger(rawStatus) &&
    rawStatus >= 100 &&
    rawStatus <= 599
      ? rawStatus
      : undefined;
  const failure = {
    ...(code ? { code } : {}),
    ...(sourceCode ? { sourceCode } : {}),
    ...(reasonParsed.success ? { reason: reasonParsed.data } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
  };
  return Object.keys(failure).length > 0 ? failure : undefined;
}

export function isRecoveryDiagnosticUploadAvailable(): boolean {
  return new CherryDiagnosticUploadClient().isAvailable;
}

/**
 * DB-free recovery upload for startup and root render failures where neither SQLite nor
 * TraceStorageService can be assumed healthy.
 */
export async function uploadRecoveryDiagnosticBundle(input: {
  reason: 'startup_failed' | 'render_failed';
  error?: Error;
  signal?: AbortSignal;
}): Promise<DiagnosticUploadResult> {
  const uploader = new CherryDiagnosticUploadClient();
  if (!uploader.isAvailable) return { status: 'submission_failed', reason: 'not_configured' };
  const signal = input.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  return runExclusiveDiagnosticUpload(Symbol('recovery-diagnostic-upload'), async () => {
    const extractedError = buildRecoveryErrorContext(input.error);
    const reportInput: DiagnosticReportInput = {
      description: `Recovery diagnostics: ${input.reason}`,
      feedback: { feature: 'other', problem: 'error' },
      context: {
        entry: 'error',
        feature: 'other',
        capturedAt: new Date().toISOString(),
        ...(extractedError ? { error: extractedError } : {}),
      },
    };
    const { bundle, tempRoot } = await buildDiagnosticBundle({
      input: reportInput,
      signal,
      recoveryMode: true,
    });
    try {
      signal.throwIfAborted();
      const result = await uploader.upload({
        description: diagnosticReportDescription(reportInput),
        fileName: bundle.fileName,
        filePath: bundle.filePath,
        signal,
      });
      if (result.status === 'uploaded') return result;
      if (result.status === 'submission_unknown') return { status: 'submission_unknown' };
      return { status: 'submission_failed', reason: result.reason };
    } finally {
      cleanup(tempRoot);
    }
  });
}

@Injectable('DiagnosticBundleService')
@DependsOn(['DbService', 'TraceStorageService'])
@ServicePhase(Phase.PostReady)
@AppStatePolicy('continue')
export class DiagnosticBundleService
  extends BaseService
  implements Pick<DiagnosticsModule, 'uploadBundle' | 'getReportStatus'>
{
  private inFlightOperation: Promise<unknown> | null = null;
  private inFlightOwner: symbol | null = null;
  private readonly uploader = new CherryDiagnosticUploadClient();
  private disposed = false;
  private readonly abort = new AbortController();
  private readRuntimeSummary?: () => DiagnosticRuntimeSummary | undefined;

  configureRuntimeSummary(reader: () => DiagnosticRuntimeSummary | undefined): void {
    this.readRuntimeSummary = reader;
  }

  getReportStatus(reportId: string, signal?: AbortSignal) {
    this.abort.signal.throwIfAborted();
    return getDiagnosticReportStatus(reportId, signal ?? this.abort.signal);
  }

  constructor(
    private readonly database: DbService,
    private readonly traces: { createDiagnosticSnapshot(): Promise<TraceDiagnosticSnapshot> },
  ) {
    super();
  }

  protected override async onInit(): Promise<void> {
    try {
      await cleanupDiagnosticTemporaryDirectories();
    } catch {
      logger.warn('Failed to clean diagnostic temporary files');
    }
    try {
      cleanupExpiredFeedbackScreenshots();
    } catch {
      logger.warn('Failed to clean expired feedback screenshots');
    }
  }

  protected override async onStop(): Promise<void> {
    this.disposed = true;
    this.abort.abort();
    if (this.inFlightOwner !== null && activeUploadOwner === this.inFlightOwner) {
      try {
        getNativeDiagnostics().cancelOperations();
      } catch {
        /* Native module may be absent in an old dev client. */
      }
    }
    await this.inFlightOperation?.catch(() => undefined);
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T | { status: 'busy' }> {
    if (this.inFlightOperation || this.disposed || activeUploadOwner !== null)
      return { status: 'busy' };
    const owner = Symbol('service-diagnostic-upload');
    const operation = runExclusiveDiagnosticUpload(owner, async () => {
      this.abort.signal.throwIfAborted();
      return action();
    });
    this.inFlightOwner = owner;
    this.inFlightOperation = operation;
    try {
      return await operation;
    } finally {
      if (this.inFlightOperation === operation) {
        this.inFlightOperation = null;
        this.inFlightOwner = null;
      }
    }
  }

  uploadBundle(input: DiagnosticReportInput): Promise<DiagnosticUploadResult> {
    return this.exclusive(async (): Promise<DiagnosticUploadResult> => {
      const parsed = DiagnosticReportInputSchema.parse(input);
      // Missing native transport or signing credentials must not trigger collection.
      if (!this.uploader.isAvailable)
        return { status: 'submission_failed', reason: 'not_configured' };
      const { bundle, tempRoot } = await buildDiagnosticBundle({
        input: parsed,
        signal: this.abort.signal,
        database: this.database,
        traces: this.traces,
        runtimeSummary: this.readRuntimeSummary,
      });
      try {
        this.abort.signal.throwIfAborted();
        const result = await this.uploader.upload({
          description: diagnosticReportDescription(parsed),
          fileName: bundle.fileName,
          filePath: bundle.filePath,
          signal: this.abort.signal,
        });
        if (result.status === 'uploaded') return result;
        if (result.status === 'submission_unknown') return { status: 'submission_unknown' };
        return { status: 'submission_failed', reason: result.reason };
      } finally {
        // Each attempt owns its ZIP, including failed, uncertain, and aborted uploads.
        // The UI keeps only the feedback text; a later submission creates a fresh archive.
        cleanup(tempRoot);
      }
    });
  }
}
