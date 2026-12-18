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
import type { TraceDiagnosticSnapshot } from '@/backend/utils/diagnosticTrace';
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
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import { getNativeDiagnostics } from '../../../../modules/diagnostics';
import { CherryDiagnosticUploadClient } from './CherryDiagnosticUploadClient';
import { getDiagnosticReportStatus } from './diagnosticReportStatus';
import {
  collectDiagnosticSources,
  SourceChangedError,
  sourceStats,
  stageSourceCandidate,
} from './sourceCollector';
import { selectBundleSources } from './sourceSelection';
import { collectDiagnosticSystemInfo } from './systemInfo';
import type { DiagnosticSourceScope, DiagnosticWarning, StagedSource } from './types';
import { writeBundleZip } from './writeBundleZip';

const logger = loggerService.withContext('DiagnosticBundleService');
// Feedback always submits the last 24 hours of logs and traces; there is no range selector.
const RANGE_DURATION_MS = 86400000;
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

@Injectable('DiagnosticBundleService')
@DependsOn(['DbService', 'TraceStorageService'])
@ServicePhase(Phase.PostReady)
@AppStatePolicy('continue')
export class DiagnosticBundleService
  extends BaseService
  implements Pick<DiagnosticsModule, 'uploadBundle' | 'getReportStatus'>
{
  private inFlightOperation: Promise<unknown> | null = null;
  private readonly uploader = new CherryDiagnosticUploadClient();
  private disposed = false;
  private readonly abort = new AbortController();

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
  }

  protected override async onStop(): Promise<void> {
    this.disposed = true;
    this.abort.abort();
    try {
      getNativeDiagnostics().cancelOperations();
    } catch {
      /* Native module may be absent in an old dev client. */
    }
    await this.inFlightOperation?.catch(() => undefined);
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T | { status: 'busy' }> {
    if (this.inFlightOperation || this.disposed) return { status: 'busy' };
    const operation = Promise.resolve().then(() => {
      this.abort.signal.throwIfAborted();
      return action();
    });
    this.inFlightOperation = operation;
    try {
      return await operation;
    } finally {
      if (this.inFlightOperation === operation) this.inFlightOperation = null;
    }
  }

  uploadBundle(input: DiagnosticReportInput): Promise<DiagnosticUploadResult> {
    return this.exclusive(async (): Promise<DiagnosticUploadResult> => {
      const parsed = DiagnosticReportInputSchema.parse(input);
      // Missing native transport or signing credentials must not trigger collection.
      if (!this.uploader.isAvailable)
        return { status: 'submission_failed', reason: 'not_configured' };
      const { bundle, tempRoot } = await this.prepare(parsed);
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

  private async collect(scope: DiagnosticSourceScope) {
    flushLogWriter();
    let snapshot: TraceDiagnosticSnapshot | undefined;
    const warnings = new Set<DiagnosticWarning>();
    try {
      snapshot = await this.traces.createDiagnosticSnapshot();
    } catch {
      warnings.add('trace_snapshot_failed');
    }
    try {
      const collection = await collectDiagnosticSources(scope, this.abort.signal, snapshot);
      for (const warning of warnings) collection.warnings.add(warning);
      if (
        snapshot &&
        (snapshot.metadata.diagnostics.droppedRecords ||
          snapshot.metadata.diagnostics.writeFailures)
      )
        collection.warnings.add('trace_records_lost');
      return { collection, snapshot };
    } catch (error) {
      disposeSnapshot(snapshot);
      throw error;
    }
  }

  private async prepare(input: DiagnosticReportInput) {
    const bundleId = randomUUID();
    let tempRoot: Directory | undefined;
    let snapshot: TraceDiagnosticSnapshot | undefined;
    try {
      this.abort.signal.throwIfAborted();
      const now = Date.now();
      const scope: DiagnosticSourceScope = {
        fromMs: now - RANGE_DURATION_MS,
        toMs: now,
        profileId: getActiveProfile().id,
      };
      const submissionContext = {
        capturedAt: new Date(now).toISOString(),
        ...readDiagnosticContext(),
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
      const fileName = `cherry-studio-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}-${bundleId}.zip`;
      const destination = new File(tempRoot, fileName);
      const collected = await this.collect(scope);
      snapshot = collected.snapshot;
      const { collection } = collected;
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
              this.abort.signal,
            ),
          );
        } catch (error) {
          this.abort.signal.throwIfAborted();
          omitted.push(candidate);
          collection.warnings.add(
            error instanceof SourceChangedError ? 'source_changed' : 'source_unreadable',
          );
        }
      }
      let plugins;
      try {
        const state = await readDiagnosticPluginState(this.database, this.abort.signal);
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
        this.abort.signal.throwIfAborted();
        collection.warnings.add('plugin_snapshot_failed');
      }
      const system = collectDiagnosticSystemInfo(collection.warnings);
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
          containsUnredactedData: true,
          publiclyShareable: false,
          uploadedAutomatically: true,
        },
        selection: {
          includeChatRecords: false,
          includeLogs: true,
          includeSystemInformation: true,
          includeTraces: true,
          persistedTracesOnly: true,
        },
        sourceLimitBytes: DIAGNOSTIC_SOURCE_LIMIT_BYTES,
        feedback: { file: 'feedback.txt', source: 'user', ...input.feedback },
        ...(input.context ? { incident: { source: 'app', ...input.context } } : {}),
        ...(input.diagnosis ? { diagnosis: input.diagnosis } : {}),
        ...(screenshot
          ? { screenshot: { file: 'screenshot.png', source: 'user', bytes: screenshot.size } }
          : {}),
        system,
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
        [
          ...staged,
          ...(screenshot ? [{ archiveName: 'screenshot.png', path: screenshot.uri }] : []),
        ],
        this.abort.signal,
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
}
