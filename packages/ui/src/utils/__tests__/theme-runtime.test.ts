import { applyFontSizeStep, applyThemeMode } from '../theme-runtime';

const mockSetTheme = jest.fn();
const mockUpdateCSSVariables = jest.fn();
let mockCurrentTheme = 'light';
let mockAdaptive = true;

jest.mock('uniwind', () => ({
  Uniwind: {
    get hasAdaptiveThemes() {
      return mockAdaptive;
    },
    get currentTheme() {
      return mockCurrentTheme;
    },
    setTheme: (theme: string) => {
      mockSetTheme(theme);
      mockAdaptive = theme === 'system';
      if (theme === 'dark' || theme === 'light') {
        mockCurrentTheme = theme;
      }
    },
    updateCSSVariables: (...args: unknown[]) => mockUpdateCSSVariables(...args),
  },
}));
describe('theme runtime', () => {
  beforeEach(() => {
    mockSetTheme.mockClear();
    mockUpdateCSSVariables.mockClear();
    mockCurrentTheme = 'light';
    mockAdaptive = true;
  });

  test('distinguishes a fixed theme from the same system color and skips duplicate updates', () => {
    applyThemeMode('system');
    expect(mockSetTheme).not.toHaveBeenCalled();
    applyThemeMode('light');
    applyThemeMode('light');
    applyThemeMode('system');
    applyThemeMode('system');
    expect(mockSetTheme.mock.calls).toEqual([['light'], ['system']]);
  });

  test('skips resetting typography at startup when step is default 0, and resets after customization', () => {
    jest.isolateModules(() => {
      const { applyFontSizeStep: applyFontIsolated, applyTheme: applyPrefsIsolated } =
        jest.requireActual<typeof import('../theme-runtime')>('../theme-runtime');

      applyPrefsIsolated('dark', 0);

      expect(mockSetTheme).toHaveBeenCalledWith('dark');
      expect(mockUpdateCSSVariables).not.toHaveBeenCalled();

      applyFontIsolated(1);
      applyFontIsolated(1);
      expect(mockUpdateCSSVariables).toHaveBeenCalledTimes(2);
      expect(mockUpdateCSSVariables).toHaveBeenLastCalledWith(
        'dark',
        expect.objectContaining({ '--ui-text-base': 18 }),
      );

      mockUpdateCSSVariables.mockClear();
      applyPrefsIsolated('dark', 0);
      expect(mockUpdateCSSVariables).toHaveBeenCalledTimes(2);
      expect(mockUpdateCSSVariables).toHaveBeenLastCalledWith(
        'dark',
        expect.objectContaining({ '--ui-text-base': 16 }),
      );

      // Once reset back to 0, repeated calls at default 0 skip redundant writes again.
      mockUpdateCSSVariables.mockClear();
      applyPrefsIsolated('dark', 0);
      expect(mockUpdateCSSVariables).not.toHaveBeenCalled();
    });
  });

  test('updates typography variables for both themes with the active theme last', () => {
    mockCurrentTheme = 'dark';

    applyFontSizeStep(1);

    const variables = expect.objectContaining({
      '--ui-text-base': 18,
      '--ui-text-base--line-height': 28,
    });
    expect(mockUpdateCSSVariables).toHaveBeenNthCalledWith(1, 'light', variables);
    expect(mockUpdateCSSVariables).toHaveBeenNthCalledWith(2, 'dark', variables);
  });
});
