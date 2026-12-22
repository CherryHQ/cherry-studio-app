import type { CanonicalParamKey } from '@cherrystudio/provider-registry';
import { Composer, RatioPicker } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import {
  type ImageParamDraft,
  parseImageRatio,
  type ResolvedImageGenerationMode,
} from '@/shared/utils/imageGenerationParams';

import { optionRatioLabel } from './imageGenerationLabels';
import { paintingResizeOptions } from './paintingResizeOptions';

/** One quiet row of model-supported shapes, attached to the next editing request. */
export function PaintingRatioShortcuts({
  mode,
  onSelect,
  values,
  visible,
}: {
  mode: ResolvedImageGenerationMode | undefined;
  onSelect: (choice: ReturnType<typeof paintingResizeOptions>[number]) => void;
  values: ImageParamDraft;
  visible: boolean;
}) {
  const { t } = useTranslation();
  const choices = paintingResizeOptions(mode, values);

  return (
    <Composer.HeaderAccessory>
      {visible && choices.length > 1 ? (
        <RatioPicker.Shortcuts
          testID="painting-ratio-shortcuts"
          choices={choices.map((choice) => ({
            label: choice.ratio,
            ratio: parseImageRatio(choice.ratio)!,
            accessibilityLabel: choice.pixels
              ? t('painting.focus.resizeToPixels', {
                  pixels: choice.pixels,
                  ratio: choice.ratio,
                })
              : t('painting.focus.resizeTo', { ratio: choice.ratio }),
            selected: Object.keys(choice.paramValues).some(
              (key) => optionRatioLabel(key as CanonicalParamKey, values[key]) === choice.ratio,
            ),
            testID: `painting-ratio-${choice.ratio}`,
            onPress: () => onSelect(choice),
          }))}
        />
      ) : null}
    </Composer.HeaderAccessory>
  );
}
