import {
  MINI_APP_MAX_VERSIONS,
  MiniAppProtocolError,
  planVersionRollback,
  retainLatestVersions,
  type MiniAppVersionSnapshot,
} from '../index';

describe('version retention and rollback planning', () => {
  function makeVersion(version: number): MiniAppVersionSnapshot {
    return {
      id: `ver-${version}`,
      appId: 'app-1',
      version,
      html: `<html><body>v${version}</body></html>`,
      htmlHash: `hash-${version}`,
      summary: `Version ${version}`,
      sourceFileEntryId: null,
      restoredFromVersion: null,
      createdAt: version * 1000,
    };
  }

  test('retains newest 10 versions descending and identifies pruned ids', () => {
    const snapshots = Array.from({ length: 13 }, (_, index) => makeVersion(index + 1));
    const plan = retainLatestVersions(snapshots, MINI_APP_MAX_VERSIONS);
    expect(plan.kept.map((item) => item.version)).toEqual([13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
    expect(plan.prunedIds).toEqual(['ver-3', 'ver-2', 'ver-1']);
  });

  test('plans rollback to an earlier version as a new monotonic head without mutating history', () => {
    const snapshots = [makeVersion(1), makeVersion(2), makeVersion(3)];
    const rollback = planVersionRollback(snapshots, 1, 3);
    expect(rollback).toEqual({
      nextVersion: 4,
      restoredFromVersion: 1,
      html: '<html><body>v1</body></html>',
      htmlHash: 'hash-1',
      sourceFileEntryId: null,
      summary: 'Restored from v1',
    });
  });

  test('rejects rollback when target version was pruned or never existed', () => {
    const snapshots = [makeVersion(4), makeVersion(5)];
    expect(() => planVersionRollback(snapshots, 2, 5)).toThrow(MiniAppProtocolError);
  });
});
