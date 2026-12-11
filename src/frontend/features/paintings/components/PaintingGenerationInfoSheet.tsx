import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import { BottomSheet, Button, Section, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import * as Clipboard from 'expo-clipboard';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { formatImageParamDisplay } from '@/frontend/components/PaintingInput';
import { useTransientValue } from '@/frontend/hooks/useTransientValue';
import type { Painting } from '@/shared/data/types/painting';

const COPIED_FEEDBACK_MS = 1500;

/** What produced a board image: the request as the user wrote it, the model, and when. */
export function PaintingGenerationInfoSheet({
  modelName,
  onDismiss,
  onRemix,
  onUsePrompt,
  painting,
}: {
  modelName: string | undefined;
  onDismiss: () => void;
  onRemix?: () => void;
  onUsePrompt?: (prompt: string) => void;
  painting: Painting;
}) {
  const { i18n, t } = useTranslation();
  const { toast } = useToast();
  const copiedFeedback = useTransientValue<boolean>(COPIED_FEEDBACK_MS, painting.id);
  const copied = copiedFeedback.value === true;

  const createdAt = new Date(painting.createdAt).toLocaleString(i18n.resolvedLanguage, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const paramEntries = Object.entries(painting.params).flatMap(([key, rawValue]) => {
    const formatted = formatImageParamDisplay(t, key, rawValue);
    return formatted ? [{ key, ...formatted }] : [];
  });

  const fullPrompt = painting.brief ?? painting.prompt;
  const promptText = fullPrompt.trim();

  const handleCopyPrompt = useCallback(async () => {
    if (!promptText) return;
    try {
      const result = await Clipboard.setStringAsync(fullPrompt);
      if (result === false) {
        toast.show({ label: t('painting.focus.info.copyFailed'), variant: 'danger' });
        return;
      }
      haptics.success();
      copiedFeedback.show(true);
    } catch {
      toast.show({ label: t('painting.focus.info.copyFailed'), variant: 'danger' });
    }
  }, [copiedFeedback, fullPrompt, promptText, t, toast]);

  const showUsePrompt = Boolean(onUsePrompt && promptText);
  const footer =
    showUsePrompt || onRemix ? (
      <View className="flex-row items-center gap-3">
        {showUsePrompt && onUsePrompt ? (
          <View className="flex-1">
            <Button
              onPress={() => onUsePrompt(fullPrompt)}
              shape="pill"
              size="footer"
              testID="painting-info-use-prompt"
              variant="tonal"
            >
              <Button.Label>{t('painting.focus.info.usePrompt')}</Button.Label>
            </Button>
          </View>
        ) : null}
        {onRemix ? (
          <View className="flex-1">
            <Button
              onPress={onRemix}
              shape="pill"
              size="footer"
              testID="painting-info-remix"
              variant="default"
            >
              <Button.Label>{t('painting.focus.info.remix')}</Button.Label>
            </Button>
          </View>
        ) : null}
      </View>
    ) : undefined;

  return (
    <BottomSheet
      closeAction={{ accessibilityLabel: t('common.close') }}
      footer={footer}
      onClose={onDismiss}
      open
      sizes={['medium', 'large']}
      testID="painting-generation-info"
      title={t('painting.focus.info.title')}
    >
      <ScrollView contentContainerClassName="gap-5 px-5 pb-6 pt-2">
        {promptText ? (
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2 px-1">
              <Text className="font-medium text-muted-foreground text-xs">
                {t('painting.focus.info.prompt')}
              </Text>
              <Button
                accessibilityLabel={
                  copied ? t('painting.focus.info.copied') : t('painting.focus.info.copyPrompt')
                }
                haptic={false}
                icon={copied ? <CheckIcon /> : <CopyIcon />}
                onPress={() => void handleCopyPrompt()}
                shape="pill"
                size="xs"
                testID="painting-info-copy-prompt"
                variant="tonal"
              >
                <Button.Label>
                  {copied ? t('painting.focus.info.copied') : t('common.copy')}
                </Button.Label>
              </Button>
            </View>
            <View className="rounded-2xl bg-card p-4" style={{ borderCurve: 'continuous' }}>
              <Text
                className="text-base text-foreground"
                selectable
                testID="painting-info-prompt-text"
              >
                {fullPrompt}
              </Text>
            </View>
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
            <Text className="px-1 font-medium text-muted-foreground text-xs">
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
      </ScrollView>
    </BottomSheet>
  );
}
