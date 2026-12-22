import { getBrandAvatarFallback } from '../brand-fallback';
describe('brand fallback', () => {
  it('matches the desktop generated fallback colors and Unicode-safe initial', () => {
    expect(getBrandAvatarFallback('codex')).toEqual({
      backgroundColor: '#46429b',
      textClass: 'text-constant-white',
      initial: 'c',
    });
    expect(getBrandAvatarFallback('E')).toEqual({
      backgroundColor: '#438910',
      textClass: 'text-constant-black',
      initial: 'E',
    });
    expect(getBrandAvatarFallback('')).toEqual({
      backgroundColor: '#448898',
      textClass: 'text-constant-black',
      initial: 'P',
    });
  });
});
