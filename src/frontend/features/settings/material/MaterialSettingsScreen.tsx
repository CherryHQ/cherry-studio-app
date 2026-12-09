import { Section, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { MaterialGallery, type MaterialGalleryOption } from '@cherrystudio/ui/visual-theme-packs';
import { useIsFocused } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreference } from '@/frontend/data/hooks';
import type { VisualMaterialThemeId } from '@/shared/data/preference';

import { SettingsScrollPage } from '../components/SettingsScrollPage';

type VisualThemeOptionConfig = {
  descriptionKey:
    | 'settings.visualTheme.description.default'
    | 'settings.visualTheme.description.livingLight'
    | 'settings.visualTheme.description.liquidMercury'
    | 'settings.visualTheme.description.kineticStardust'
    | 'settings.visualTheme.description.solarAmber';
  id: VisualMaterialThemeId;
  labelKey:
    | 'settings.visualTheme.option.default'
    | 'settings.visualTheme.option.livingLight'
    | 'settings.visualTheme.option.liquidMercury'
    | 'settings.visualTheme.option.kineticStardust'
    | 'settings.visualTheme.option.solarAmber';
};

const VISUAL_THEME_OPTIONS: readonly VisualThemeOptionConfig[] = [
  {
    descriptionKey: 'settings.visualTheme.description.default',
    id: 'default',
    labelKey: 'settings.visualTheme.option.default',
  },
  {
    descriptionKey: 'settings.visualTheme.description.livingLight',
    id: 'living-light',
    labelKey: 'settings.visualTheme.option.livingLight',
  },
  {
    descriptionKey: 'settings.visualTheme.description.liquidMercury',
    id: 'liquid-mercury',
    labelKey: 'settings.visualTheme.option.liquidMercury',
  },
  {
    descriptionKey: 'settings.visualTheme.description.kineticStardust',
    id: 'kinetic-stardust',
    labelKey: 'settings.visualTheme.option.kineticStardust',
  },
  {
    descriptionKey: 'settings.visualTheme.description.solarAmber',
    id: 'solar-amber',
    labelKey: 'settings.visualTheme.option.solarAmber',
  },
];

/**
 * Dedicated Material settings screen presenting live miniature chat-scene preview cards for each
 * registered visual pack while locking selection to `'default'` under active Reduce Motion and
 * pausing GPU clocks when unfocused or while prewarming shaders asynchronously.
 */
export default function MaterialSettingsScreen() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const isFocused = useIsFocused();
  const [visualThemeId, setVisualThemeId] = usePreference('ui.visual_theme');
  const reducedMotion = useLiveReducedMotion();
  const effectiveId: VisualMaterialThemeId = reducedMotion ? 'default' : visualThemeId;
  const previewPaused = reducedMotion || !isFocused;

  const reducedMotionHint = reducedMotion ? t('settings.visualTheme.reducedMotionHint') : undefined;
  const options = useMemo<MaterialGalleryOption<VisualMaterialThemeId>[]>(
    () =>
      VISUAL_THEME_OPTIONS.map((option) => ({
        accessibilityHint: option.id === 'default' ? undefined : reducedMotionHint,
        description: t(option.descriptionKey),
        id: option.id,
        label: t(option.labelKey),
      })),
    [reducedMotionHint, t],
  );

  const handleSelect = (nextTheme: VisualMaterialThemeId) => {
    if (reducedMotion || nextTheme === visualThemeId) return;
    haptics.light();
    void setVisualThemeId(nextTheme).catch(() => {
      toast.show({ label: t('settings.visualTheme.saveFailed'), variant: 'danger' });
    });
  };

  return (
    <SettingsScrollPage gap="section" headerProps={{ title: t('settings.visualTheme.title') }}>
      <Section footer={reducedMotionHint}>
        <Section.Item testID="material-theme-gallery">
          <MaterialGallery
            disabled={reducedMotion}
            onSelect={handleSelect}
            options={options}
            paused={previewPaused}
            reducedMotion={reducedMotion}
            selectedId={effectiveId}
          />
        </Section.Item>
      </Section>
    </SettingsScrollPage>
  );
}
