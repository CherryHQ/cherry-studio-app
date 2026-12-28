import { ImageGenerationLoader, GenerationFrame } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

/**
 * Holds a generating image's requested shape at full message width with the
 * shared loader, until the image's own file part takes its place.
 */
export function PendingImagePart({
  aspectRatio,
  testID,
}: {
  aspectRatio: number;
  testID?: string;
}) {
  const { t } = useI18n();
  return (
    <GenerationFrame aspectRatio={aspectRatio}>
      {(size) => (
        <ImageGenerationLoader
          accessibilityLabel={t('painting.status.generating')}
          active
          testID={testID}
          {...size}
        />
      )}
    </GenerationFrame>
  );
}
