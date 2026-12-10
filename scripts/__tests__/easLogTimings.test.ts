import { createEasStageTimingTracker, parseEasStageTimings } from '../release/easLogTimings';

describe('parseEasStageTimings', () => {
  it('returns an empty object for empty or marker-free logs', () => {
    expect(parseEasStageTimings('')).toEqual({});
    expect(parseEasStageTimings('regular output without markers\njust lines')).toEqual({});
  });

  it('extracts EAS phase transitions, explicit durations, Xcode timing summaries, and iOS symbol timings', () => {
    const sample = [
      '2026-12-10T01:00:00.000Z [INSTALL_DEPENDENCIES] Installing dependencies',
      '2026-12-10T01:00:12.500Z [PREBUILD] Running prebuild',
      '[INSTALL_PODS] Done in 1m 5.5s',
      'Build Timing Summary',
      'CompileC (124 tasks) | 18.250 seconds',
      'CompileSwiftSources (18 tasks) | 42.100 seconds',
      '',
      '[uploadIosSymbols] timings: copy=210ms zip=1.5s verifyZip=450ms inspect=320ms upload=4200ms total=6680ms',
    ].join('\n');

    expect(parseEasStageTimings(sample)).toEqual({
      'eas.INSTALL_DEPENDENCIES': 12_500,
      'eas.INSTALL_PODS': 65_500,
      'xcode.CompileC': 18_250,
      'xcode.CompileSwiftSources': 42_100,
      'iosSymbols.copy': 210,
      'iosSymbols.zip': 1_500,
      'iosSymbols.verifyZip': 450,
      'iosSymbols.inspect': 320,
      'iosSymbols.upload': 4_200,
      'iosSymbols.total': 6_680,
    });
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
