import { parseEasStageTimings } from '../release/easLogTimings';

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
});
