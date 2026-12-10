import { createEasStageTimingTracker } from '../release/easLogTimings';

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
