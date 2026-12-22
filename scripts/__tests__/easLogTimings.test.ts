import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createEasStageTimingTracker,
  parseXcodeCompilationCacheMetrics,
  readXcodeCompilationCacheMetrics,
} from '../release/easLogTimings';

describe('createEasStageTimingTracker', () => {
  it('returns an empty object for empty or marker-free logs', () => {
    const tracker = createEasStageTimingTracker();
    tracker.observeLine('', 1_000);
    tracker.observeLine('regular output without markers', 2_000);
    expect(tracker.finish(3_000)).toEqual({});
  });

  it('tracks real plain [PHASE] streaming lines including EAGER_BUNDLE and prefixed [ON_BUILD_SUCCESS_HOOK] symbol timings', () => {
    const tracker = createEasStageTimingTracker();
    tracker.observeLine('[INSTALL_DEPENDENCIES] Installing pnpm dependencies', 1_000);
    tracker.observeLine('[EAGER_BUNDLE] Bundling JS', 10_000);
    tracker.observeLine('[INSTALL_PODS] Installing CocoaPods', 15_000);
    tracker.observeLine('[CONFIGURE_XCODE_PROJECT] Configuring project', 22_000);
    tracker.observeLine('[RUN_FASTLANE] Building archive', 25_000);
    tracker.observeLine('[CLEAN_UP_CREDENTIALS] Cleaning credentials', 58_000);
    tracker.observeLine('[ON_BUILD_SUCCESS_HOOK] Uploading symbols...', 60_000);
    tracker.observeLine(
      '[ON_BUILD_SUCCESS_HOOK] [uploadIosSymbols] timings: copy=100ms zip=200ms verifyZip=50ms inspect=150ms upload=3000ms total=3500ms',
      61_000,
    );

    expect(tracker.finish(65_000)).toEqual({
      'eas.INSTALL_DEPENDENCIES': 9_000,
      'eas.EAGER_BUNDLE': 5_000,
      'eas.INSTALL_PODS': 7_000,
      'eas.CONFIGURE_XCODE_PROJECT': 3_000,
      'eas.RUN_FASTLANE': 33_000,
      'eas.CLEAN_UP_CREDENTIALS': 2_000,
      'eas.ON_BUILD_SUCCESS_HOOK': 5_000,
      'iosSymbols.copy': 100,
      'iosSymbols.zip': 200,
      'iosSymbols.verifyZip': 50,
      'iosSymbols.inspect': 150,
      'iosSymbols.upload': 3_000,
      'iosSymbols.total': 3_500,
    });
  });
});

describe('Xcode compilation cache metrics', () => {
  it.each([
    ['Compilation cache: 3 hits, 1 miss', 3, 4],
    ['note: 1 hit / 1 cacheable task (100%)', 1, 1],
    ['[RUN_FASTLANE] 0 hits / 3 tasks', 0, 3],
    ['Swift cache hits: 2, misses: 1\nClang compilation cache: 4 hits, 2 misses', 6, 9],
    [
      'Swift cache: 5 hits, 0 misses\nnote: 4 hits / 6 cacheable tasks (67%)\nnote: 4 hits / 6 cacheable tasks (67%)',
      4,
      6,
    ],
  ] as const)('reads %s', (log, cacheHits, cacheableTasks) => {
    expect(parseXcodeCompilationCacheMetrics(log)).toEqual({
      cacheMetricsAvailable: true,
      cacheHits,
      cacheableTasks,
      cacheHitRate: cacheHits / cacheableTasks,
    });
  });

  it('does not invent misses or a hit rate when the summary is absent or invalid', () => {
    expect(
      parseXcodeCompilationCacheMetrics(
        'Cache hit for A.swift\n7 hits / 3 tasks\nGradle cache: 2 hits, 3 misses',
      ),
    ).toEqual({ cacheMetricsAvailable: false });
    expect(parseXcodeCompilationCacheMetrics('Compilation cache: 0 hits, 0 misses')).toEqual({
      cacheMetricsAvailable: true,
      cacheHits: 0,
      cacheableTasks: 0,
    });
  });

  it('scans only bounded .log tails and tolerates missing logs', () => {
    const root = mkdtempSync(join(tmpdir(), 'cherry-cache-logs-'));
    try {
      expect(readXcodeCompilationCacheMetrics(root)).toEqual({ cacheMetricsAvailable: false });
      mkdirSync(join(root, 'logs'));
      writeFileSync(join(root, 'logs/build.txt'), '1 hit / 2 cacheable tasks');
      writeFileSync(
        join(root, 'logs/old.log'),
        'Compilation cache: 1 hit, 1 miss\n' + 'x'.repeat(1024 * 1024),
      );
      expect(readXcodeCompilationCacheMetrics(root)).toEqual({ cacheMetricsAvailable: false });
      writeFileSync(
        join(root, 'logs/build.log'),
        'x'.repeat(1024 * 1024) + '\n3 hits / 4 cacheable tasks',
      );
      expect(readXcodeCompilationCacheMetrics(root)).toMatchObject({
        cacheMetricsAvailable: true,
        cacheHitRate: 0.75,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
