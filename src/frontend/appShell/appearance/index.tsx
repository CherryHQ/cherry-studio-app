import { applyTheme } from '@cherrystudio/ui/utils';
import { useEffect } from 'react';

import { useMultiplePreferences } from '@/frontend/data/hooks';

const appearance = { themeMode: 'ui.theme_mode', fontSizeStep: 'ui.font_size_step' } as const;

/** Settings screens preview edits directly. Writes from chat arrive via the preference service. */
export function AppearancePreferenceObserver() {
  const [{ themeMode, fontSizeStep }] = useMultiplePreferences(appearance);
  useEffect(() => {
    applyTheme(themeMode, fontSizeStep);
  }, [themeMode, fontSizeStep]);
  return null;
}
