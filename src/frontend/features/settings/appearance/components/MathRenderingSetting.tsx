import { PreferenceSwitchItem } from '../../components/PreferenceSwitchItem';

export function MathRenderingSetting() {
  return (
    <PreferenceSwitchItem
      preferenceKey="chat.math_rendering.enabled"
      labelKey="settings.mathRendering.title"
      failedKey="settings.mathRendering.saveFailed"
      testID="settings-math-rendering"
    />
  );
}
