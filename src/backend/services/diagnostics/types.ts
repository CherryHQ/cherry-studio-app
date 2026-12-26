export type DiagnosticSourceScope = {
  readonly fromMs: number;
  readonly toMs: number;
  readonly profileId: string | undefined;
  readonly includeUnattributed?: boolean;
};
export type DiagnosticFileSourceKind = 'logs' | 'traces';
export type DiagnosticWarning =
  | 'log_records_lost'
  | 'malformed_lines'
  | 'recovery_mode'
  | 'size_limit_reached'
  | 'source_changed'
  | 'source_unreadable'
  | 'system_info_unavailable'
  | 'trace_snapshot_failed'
  | 'trace_records_lost'
  | 'plugin_snapshot_failed'
  | 'plugin_snapshot_truncated';
export type DiagnosticRuntimeSummary = {
  readonly networkRouting?: {
    readonly egressRegion: 'CN' | 'GLOBAL' | 'unknown';
    readonly catalogEdition: 'cn' | 'global' | 'unknown';
  };
  readonly cloud?: {
    readonly phase: string;
    readonly accountIssue: string | null;
    readonly gatewayCooldownActive: boolean;
    readonly autoPolicyLoaded: boolean;
  };
};
export type SourceIdentity = {
  readonly size: number;
  readonly modifiedAt: number;
  readonly fileKey: string;
};
export type SourceCandidate = {
  readonly archiveName: string;
  readonly eligibleBytes: number;
  readonly identity: SourceIdentity;
  readonly kind: DiagnosticFileSourceKind;
  readonly latestAt: number;
  readonly malformedLineCount: number;
  readonly sourcePath: string;
};
export type StagedSource = {
  readonly archiveName: string;
  readonly bytes: number;
  readonly kind: DiagnosticFileSourceKind;
  readonly malformedLineCount: number;
  readonly path: string;
};
export type SourceCollection = {
  logs: SourceCandidate[];
  traces: SourceCandidate[];
  warnings: Set<DiagnosticWarning>;
};
