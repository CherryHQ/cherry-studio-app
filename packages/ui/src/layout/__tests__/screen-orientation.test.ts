import { isPhonePortraitPolicyDevice, resolveScreenOrientation } from '../screen-orientation';

describe('screen-orientation', () => {
  describe('isPhonePortraitPolicyDevice', () => {
    it('returns true for phones in both portrait and landscape dimensions', () => {
      expect(isPhonePortraitPolicyDevice({ width: 390, height: 844 })).toBe(true);
      expect(isPhonePortraitPolicyDevice({ width: 844, height: 390 })).toBe(true);
      expect(isPhonePortraitPolicyDevice({ width: 412, height: 915, isPad: false })).toBe(true);
    });

    it('returns false for iPad and sw600dp tablets or unfolded displays', () => {
      expect(isPhonePortraitPolicyDevice({ width: 390, height: 844, isPad: true })).toBe(false);
      expect(isPhonePortraitPolicyDevice({ width: 768, height: 1024 })).toBe(false);
      expect(isPhonePortraitPolicyDevice({ width: 1024, height: 768 })).toBe(false);
      expect(isPhonePortraitPolicyDevice({ width: 600, height: 900 })).toBe(false);
    });
  });

  describe('resolveScreenOrientation', () => {
    it('locks phones to portrait_up by default and frees them on allow-landscape routes', () => {
      expect(resolveScreenOrientation('default', { width: 390, height: 844 })).toBe('portrait_up');
      expect(resolveScreenOrientation('allow-landscape', { width: 390, height: 844 })).toBe(
        'default',
      );
      expect(resolveScreenOrientation('allow-landscape', { width: 844, height: 390 })).toBe(
        'default',
      );
    });

    it('leaves tablets and iPad unrestricted for every policy', () => {
      expect(resolveScreenOrientation('default', { width: 768, height: 1024, isPad: true })).toBe(
        undefined,
      );
      expect(
        resolveScreenOrientation('allow-landscape', { width: 768, height: 1024, isPad: true }),
      ).toBe(undefined);
      expect(resolveScreenOrientation('default', { width: 600, height: 960 })).toBe(undefined);
    });
  });
});
