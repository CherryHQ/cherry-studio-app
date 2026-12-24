import {
  isPhonePortraitPolicyDevice,
  resolveModalSupportedOrientations,
  resolveScreenOrientation,
} from '../screen-orientation';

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

    it('leaves iPad unrestricted and explicitly unlocks Android tablets', () => {
      expect(
        resolveScreenOrientation('default', {
          width: 768,
          height: 1024,
          isPad: true,
          platform: 'ios',
        }),
      ).toBe(undefined);
      expect(
        resolveScreenOrientation('allow-landscape', {
          width: 768,
          height: 1024,
          isPad: true,
          platform: 'ios',
        }),
      ).toBe(undefined);
      expect(
        resolveScreenOrientation('default', {
          width: 600,
          height: 960,
          platform: 'android',
        }),
      ).toBe('default');
      expect(
        resolveScreenOrientation('allow-landscape', {
          width: 600,
          height: 960,
          platform: 'android',
        }),
      ).toBe('default');
    });
  });

  describe('resolveModalSupportedOrientations', () => {
    it('allows all orientations on iPad and tablets', () => {
      const expected = ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'];
      expect(
        resolveModalSupportedOrientations('portrait-only-on-phone', {
          screenWidth: 768,
          screenHeight: 1024,
          windowWidth: 768,
          windowHeight: 1024,
          isPad: true,
        }),
      ).toEqual(expected);
      expect(
        resolveModalSupportedOrientations('follow-current-on-phone', {
          screenWidth: 1280,
          screenHeight: 800,
          windowWidth: 480,
          windowHeight: 800,
        }),
      ).toEqual(expected);
    });

    it('locks portrait-only-on-phone modals to portrait on phones', () => {
      expect(
        resolveModalSupportedOrientations('portrait-only-on-phone', {
          screenWidth: 390,
          screenHeight: 844,
          windowWidth: 844,
          windowHeight: 390,
        }),
      ).toEqual(['portrait']);
    });

    it('matches current orientation for follow-current-on-phone modals on phones', () => {
      expect(
        resolveModalSupportedOrientations('follow-current-on-phone', {
          screenWidth: 390,
          screenHeight: 844,
          windowWidth: 390,
          windowHeight: 844,
        }),
      ).toEqual(['portrait']);
      expect(
        resolveModalSupportedOrientations('follow-current-on-phone', {
          screenWidth: 390,
          screenHeight: 844,
          windowWidth: 844,
          windowHeight: 390,
        }),
      ).toEqual(['landscape-left', 'landscape-right']);
    });
  });
});
