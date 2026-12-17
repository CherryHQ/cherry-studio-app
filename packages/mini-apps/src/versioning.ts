import {
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
  type MiniAppVersionSnapshot,
  type MiniAppVersionSummary,
} from './types';

export type VersionRetentionPlan<T extends Pick<MiniAppVersionSummary, 'id' | 'version'>> = {
  kept: T[];
  prunedIds: string[];
};

/**
 * Retains only the newest `maxVersions` snapshots ordered descending by monotonic `version`.
 * Pruning HTML versions never touches KV or table user data.
 */
export function retainLatestVersions<T extends Pick<MiniAppVersionSummary, 'id' | 'version'>>(
  versions: readonly T[],
  maxVersions = MINI_APP_MAX_VERSIONS,
): VersionRetentionPlan<T> {
  const limit = Math.max(1, Math.floor(maxVersions));
  const sorted = [...versions].sort((left, right) => right.version - left.version);
  return {
    kept: sorted.slice(0, limit),
    prunedIds: sorted.slice(limit).map((item) => item.id),
  };
}

export type VersionRollbackPlan = {
  nextVersion: number;
  restoredFromVersion: number;
  html: string;
  htmlHash: string;
  sourceFileEntryId: string | null;
  summary: string;
};

/**
 * Plans a rollback to an existing retained version snapshot.
 * Promotes the historical HTML into a new monotonic head version so the rollback
 * itself stays auditable and reversible, while preserving 100% of KV and table data.
 */
export function planVersionRollback(
  versions: readonly MiniAppVersionSnapshot[],
  targetVersion: number,
  currentVersion: number,
): VersionRollbackPlan {
  if (!Number.isInteger(targetVersion) || targetVersion <= 0) {
    throw new MiniAppProtocolError('invalid_input', 'Target version must be a positive integer.');
  }
  const target = versions.find((entry) => entry.version === targetVersion);
  if (!target) {
    throw new MiniAppProtocolError(
      'not_found',
      `Version v${targetVersion} is not available in retained history.`,
    );
  }
  const highestVersion = versions.reduce(
    (max, entry) => (entry.version > max ? entry.version : max),
    currentVersion,
  );
  return {
    nextVersion: highestVersion + 1,
    restoredFromVersion: target.version,
    html: target.html,
    htmlHash: target.htmlHash,
    sourceFileEntryId: target.sourceFileEntryId,
    summary: `Restored from v${target.version}`,
  };
}
