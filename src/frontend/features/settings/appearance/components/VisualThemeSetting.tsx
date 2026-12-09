import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { Glyph, Section, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { usePreference } from '@/frontend/data/hooks';
import type { VisualMaterialThemeId } from '@/shared/data/preference';

const VISUAL_THEME_LABEL_KEYS: Record<
  VisualMaterialThemeId,
  | 'settings.visualTheme.option.default'
  | 'settings.visualTheme.option.livingLight'
  | 'settings.visualTheme.option.liquidMercury'
  | 'settings.visualTheme.option.kineticStardust'
  | 'settings.visualTheme.option.solarAmber'
> = {
  default: 'settings.visualTheme.option.default',
  'kinetic-stardust': 'settings.visualTheme.option.kineticStardust',
  'liquid-mercury': 'settings.visualTheme.option.liquidMercury',
  'living-light': 'settings.visualTheme.option.livingLight',
  'solar-amber': 'settings.visualTheme.option.solarAmber',
};

/**
 * Compact navigation row in Appearance settings showing the active material name and pushing
 * the dedicated Material gallery screen (`/settings/material`).
 */
export function VisualThemeSetting() {
  const { t } = useTranslation();
  const router = useRouter();
  const [visualThemeId] = usePreference('ui.visual_theme');
  const reducedMotion = useLiveReducedMotion();
  const effectiveId: VisualMaterialThemeId = reducedMotion ? 'default' : visualThemeId;

  return (
    <Section.Item
      label={t('settings.visualTheme.title')}
      onPress={() => router.push('/settings/material')}
      testID="settings-visual-theme"
      trailing={
        <Inline align="center" gap="tight">
          <Typography.Body align="right">{t(VISUAL_THEME_LABEL_KEYS[effectiveId])}</Typography.Body>
          <Glyph icon={ChevronRightIcon} size="control" tone="muted" />
        </Inline>
      }
    />
  );
}
