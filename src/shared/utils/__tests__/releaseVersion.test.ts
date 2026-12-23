import {
  compareReleaseVersions,
  parseReleaseVersion,
  tryParseReleaseVersion,
} from '../releaseVersion';

describe('releaseVersion', () => {
  it('parses numeric release versions', () => {
    expect(parseReleaseVersion('0.7.2')).toEqual([0, 7, 2]);
    expect(parseReleaseVersion('1.2.3.4')).toEqual([1, 2, 3, 4]);
    expect(() => parseReleaseVersion('v1.2.3')).toThrow('Invalid release version');
    expect(() => parseReleaseVersion('1.2.3-beta.1')).toThrow('Invalid release version');
  });

  it('compares numeric release versions across lengths', () => {
    expect(compareReleaseVersions('0.7', '0.7.0')).toBe(0);
    expect(compareReleaseVersions('0.7.2', '0.8.0')).toBe(-1);
    expect(compareReleaseVersions('0.10.0', '0.9.9')).toBe(1);
  });

  it('safely validates nullable version strings', () => {
    expect(tryParseReleaseVersion(' 0.7.2 ')).toBe('0.7.2');
    expect(tryParseReleaseVersion(null)).toBeNull();
    expect(tryParseReleaseVersion(undefined)).toBeNull();
    expect(tryParseReleaseVersion('')).toBeNull();
    expect(tryParseReleaseVersion('unknown')).toBeNull();
  });
});
