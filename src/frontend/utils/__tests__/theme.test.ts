import { ThemeMode } from '@/shared/data/preference';

import { applyFontSizeStepPreference } from '../theme';

const mockSetTheme = jest.fn();
const mockUpdateCSSVariables = jest.fn();
let mockCurrentTheme = 'light';

jest.mock('uniwind', () => ({
  Uniwind: {
    get currentTheme() {
      return mockCurrentTheme;
    },
    setTheme: (theme: string) => {
      mockSetTheme(theme);
      if (theme === 'dark' || theme === 'light') {
        mockCurrentTheme = theme;
      }
    },
    updateCSSVariables: (...args: unknown[]) => mockUpdateCSSVariables(...args),
  },
}));
jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));

describe('theme runtime', () => {
  beforeEach(() => {
    mockSetTheme.mockClear();
    mockUpdateCSSVariables.mockClear();
    mockCurrentTheme = 'light';
  });

  test('skips resetting typography at startup when step is default 0, and resets after customization', () => {
    jest.isolateModules(() => {
      const {
        applyFontSizeStepPreference: applyFontIsolated,
        applyThemePreferences: applyPrefsIsolated,
      } = jest.requireActual<typeof import('../theme')>('../theme');

      applyPrefsIsolated(ThemeMode.dark, 0);

      expect(mockSetTheme).toHaveBeenCalledWith('dark');
      expect(mockUpdateCSSVariables).not.toHaveBeenCalled();

      applyFontIsolated(1);
      expect(mockUpdateCSSVariables).toHaveBeenCalledTimes(2);
      expect(mockUpdateCSSVariables).toHaveBeenLastCalledWith(
        'dark',
        expect.objectContaining({ '--ui-text-base': 18 }),
      );

      mockUpdateCSSVariables.mockClear();
      applyPrefsIsolated(ThemeMode.dark, 0);
      expect(mockUpdateCSSVariables).toHaveBeenCalledTimes(2);
      expect(mockUpdateCSSVariables).toHaveBeenLastCalledWith(
        'dark',
        expect.objectContaining({ '--ui-text-base': 16 }),
      );

      // Once reset back to 0, repeated calls at default 0 skip redundant writes again.
      mockUpdateCSSVariables.mockClear();
      applyPrefsIsolated(ThemeMode.dark, 0);
      expect(mockUpdateCSSVariables).not.toHaveBeenCalled();
    });
  });

  test('updates typography variables for both themes with the active theme last', () => {
    mockCurrentTheme = 'dark';

    applyFontSizeStepPreference(1);

    const variables = expect.objectContaining({
      '--ui-text-base': 18,
      '--ui-text-base--line-height': 28,
    });
    expect(mockUpdateCSSVariables).toHaveBeenNthCalledWith(1, 'light', variables);
    expect(mockUpdateCSSVariables).toHaveBeenNthCalledWith(2, 'dark', variables);
  });
});
