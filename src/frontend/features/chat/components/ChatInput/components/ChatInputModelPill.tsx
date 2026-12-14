import XIcon from '@cherrystudio/app-icons/icons/x';
import { Glyph } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { ComposerModelPill } from '@/frontend/components/Composer';
import {
  ModelPickerIcon,
  type ModelPickerModelItem,
  useModelPickerData,
} from '@/frontend/components/ModelPicker';
import type { UniqueModelId } from '@/shared/data/types/model';

/** Overlapping avatars stay legible up to three; the count names the rest. */
const STACKED_AVATAR_COUNT = 3;

/**
 * The composer's model control. Several one-send models show as stacked
 * avatars with a count and a clear button that returns to the conversation's model.
 */
export function ChatInputModelPill({
  disabled,
  model,
  onClearReplyModels,
  onPress,
  replyModels,
}: {
  disabled: boolean;
  model?: ModelPickerModelItem;
  onClearReplyModels: () => void;
  onPress: () => void;
  replyModels: readonly UniqueModelId[] | null;
}) {
  if (!replyModels)
    return (
      <ComposerModelPill
        disabled={disabled}
        icon={
          model ? (
            <ModelPickerIcon model={model.model} provider={model.provider} size={20} />
          ) : undefined
        }
        label={model?.model.name}
        onPress={onPress}
      />
    );
  return (
    <StackedReplyModelPill
      disabled={disabled}
      onClearReplyModels={onClearReplyModels}
      onPress={onPress}
      replyModels={replyModels}
    />
  );
}

function StackedReplyModelPill({
  disabled,
  onClearReplyModels,
  onPress,
  replyModels,
}: {
  disabled: boolean;
  onClearReplyModels: () => void;
  onPress: () => void;
  replyModels: readonly UniqueModelId[];
}) {
  const { t } = useTranslation();
  const modelPickerData = useModelPickerData({ modelType: 'all' });
  const stacked = replyModels
    .slice(0, STACKED_AVATAR_COUNT)
    .flatMap((modelId) => modelPickerData.getModelItem(modelId) ?? []);
  return (
    <ComposerModelPill
      disabled={disabled}
      icon={
        <Inline align="stretch">
          {stacked.map((item, index) => (
            <View
              className={index > 0 ? '-ml-1.5 rounded-full border border-card' : undefined}
              key={item.modelId}
            >
              <ModelPickerIcon model={item.model} provider={item.provider} size={18} />
            </View>
          ))}
        </Inline>
      }
      label={t('chat.multiModel.selectedModels', { count: replyModels.length })}
      onPress={onPress}
    >
      <Pressable
        accessibilityLabel={t('chat.multiModel.clear')}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={8}
        onPress={onClearReplyModels}
        testID="composer-reply-models-clear"
      >
        <Glyph icon={XIcon} size="caption" tone="muted" />
      </Pressable>
    </ComposerModelPill>
  );
}
