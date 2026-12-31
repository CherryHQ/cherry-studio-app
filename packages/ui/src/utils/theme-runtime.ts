import { Uniwind } from 'uniwind';

import { createTypographyCSSVariables, type TypographySizeStep } from './typography-scale';

type Mode = 'light' | 'dark' | 'system';

/** Non-React integrations read the same resolved theme as live artwork. */
export function getProductColorScheme() {
  return Uniwind.currentTheme === 'dark' ? 'dark' : 'light';
}

function updateBothThemes(variables: Record<string, string | number>) {
  const activeTheme = getProductColorScheme();
  const inactiveTheme = activeTheme === 'light' ? 'dark' : 'light';
  // Update the visible surface last so the active stylesheet stays in sync.
  Uniwind.updateCSSVariables(inactiveTheme, variables);
  Uniwind.updateCSSVariables(activeTheme, variables);
}

export function applyThemeMode(themeMode: Mode) {
  const activeMode = Uniwind.hasAdaptiveThemes ? 'system' : Uniwind.currentTheme;
  if (themeMode !== activeMode) Uniwind.setTheme(themeMode);
}

let appliedFontSizeStep: TypographySizeStep = 0;

export function applyFontSizeStep(fontSizeStep: TypographySizeStep) {
  if (fontSizeStep === appliedFontSizeStep) return;
  updateBothThemes(createTypographyCSSVariables(fontSizeStep));
  appliedFontSizeStep = fontSizeStep;
}

export function applyTheme(themeMode: Mode, fontSizeStep: TypographySizeStep) {
  applyThemeMode(themeMode);
  applyFontSizeStep(fontSizeStep);
}
