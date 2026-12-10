import { BottomSheet, Button, Section } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { formatImageParamDisplay } from '@/frontend/components/PaintingInput';
import type { Painting } from '@/shared/data/types/painting';

/** What produced the focused image: the request as the user wrote it, the model, and when. */
export function PaintingGenerationInfoSheet({
  modelName,
  onDismiss,
  onRemix,
  painting,
}: {
  modelName: string | undefined;
  onDismiss: () => void;
  onRemix?: () => void;
  painting: Painting;
}) {
  const { i18n, t } = useTranslation();
  const createdAt = new Date(painting.createdAt).toLocaleString(i18n.resolvedLanguage, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const paramEntries = Object.entries(painting.params).flatMap(([key, rawValue]) => {
    const formatted = formatImageParamDisplay(t, key, rawValue);
    return formatted ? [{ key, ...formatted }] : [];
  });

  const promptText = (painting.brief ?? painting.prompt).trim();

  return (
    <BottomSheet
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={onDismiss}
      open
      size="medium"
      testID="painting-generation-info"
      title={t('painting.focus.info.title')}
    >
      <ScrollView contentContainerClassName="gap-5 px-5 pb-8 pt-2">
        {promptText ? (
          <View className="gap-2">
            <Text className="font-medium text-muted-foreground text-xs">
              {t('painting.focus.info.prompt')}
            </Text>
            <Text className="text-base text-foreground" selectable>
              {painting.brief ?? painting.prompt}
            </Text>
          </View>
        ) : null}
        <Section>
          {painting.mode === 'upscale' ? (
            <Section.Item
              label={t('painting.focus.info.mode')}
              trailing={
                <Text className="text-base text-foreground">{t('painting.mode.upscale')}</Text>
              }
            />
          ) : null}
          <Section.Item
            label={t('painting.focus.info.model')}
            trailing={
              <Text className="max-w-56 text-base text-foreground" numberOfLines={1}>
                {modelName ?? t('painting.focus.info.unknownModel')}
              </Text>
            }
          />
          <Section.Item
            label={t('painting.focus.info.createdAt')}
            trailing={<Text className="text-base text-foreground">{createdAt}</Text>}
          />
        </Section>
        {paramEntries.length > 0 ? (
          <View className="gap-2">
            <Text className="font-medium text-muted-foreground text-xs">
              {t('painting.focus.info.parameters')}
            </Text>
            <Section>
              {paramEntries.map((item) => (
                <Section.Item
                  key={item.key}
                  label={item.label}
                  trailing={
                    <Text className="max-w-56 text-base text-foreground" numberOfLines={1}>
                      {item.value}
                    </Text>
                  }
                />
              ))}
            </Section>
          </View>
        ) : null}
        {onRemix ? (
          <Button
            onPress={onRemix}
            shape="pill"
            size="lg"
            testID="painting-info-remix"
            variant="tonal"
          >
            <Button.Label>{t('painting.focus.info.remix')}</Button.Label>
          </Button>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}
