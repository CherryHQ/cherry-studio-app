import { Button, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { FileEntryPreview } from '@/frontend/components/FileEntryPreview';

import type { PaintingReference } from './usePaintingReference';

export function PaintingReferencePicker({ reference }: { reference: PaintingReference }) {
  const { t } = useTranslation();

  if (!reference.isPickerOpen) return null;

  return (
    <View className="gap-2 pb-2">
      <Typography.Description>{t('painting.input.chooseReference')}</Typography.Description>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerClassName="gap-2">
        {reference.images.map((image, index) => (
          <ContentStack align="center" gap="tight" key={image.fileEntryId}>
            <FileEntryPreview entryId={image.fileEntryId} variant="attachment" />
            <Button
              accessibilityLabel={t('painting.input.useReferenceNumber', { number: index + 1 })}
              onPress={() => reference.select(image)}
              size="sm"
              variant="secondary"
            >
              <Button.Label>{t('painting.input.useReference')}</Button.Label>
            </Button>
          </ContentStack>
        ))}
      </ScrollView>
      <Button onPress={reference.clear} size="sm" variant="ghost">
        <Button.Label>{t('painting.input.newImage')}</Button.Label>
      </Button>
    </View>
  );
}
