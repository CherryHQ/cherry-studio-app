import { Composer } from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { FeatureGuideTarget, useRecordGuideAction } from '@/frontend/appShell/featureGuide';
import { ComposerModelPill } from '@/frontend/components/Composer';
import {
  ModelPickerIcon,
  type ModelPickerModelItem,
  useModelPickerData,
} from '@/frontend/components/ModelPicker';
import type { UniqueModelId } from '@/shared/data/types/model';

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
  const recordGuideAction = useRecordGuideAction();
  const handlePress = () => {
    recordGuideAction('chat.model_switched');
    onPress();
  };
  if (!replyModels)
    return (
      <FeatureGuideTarget targetId="chat.model_selector">
        <ComposerModelPill
          disabled={disabled}
          icon={
            model ? (
              <ModelPickerIcon
                model={model.model}
                provider={model.provider}
                size={avatarMetrics.control}
              />
            ) : undefined
          }
          label={model?.model.name}
          onPress={handlePress}
        />
      </FeatureGuideTarget>
    );
  return (
    <FeatureGuideTarget targetId="chat.model_selector">
      <StackedReplyModelPill
        disabled={disabled}
        onClearReplyModels={onClearReplyModels}
        onPress={handlePress}
        replyModels={replyModels}
      />
    </FeatureGuideTarget>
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
  return (
    <ComposerModelPill
      disabled={disabled}
      icon={
        <Composer.IconStack
          ids={replyModels}
          renderIcon={(modelId, size) => {
            const item = modelPickerData.getModelItem(modelId);
            return item ? (
              <ModelPickerIcon model={item.model} provider={item.provider} size={size} />
            ) : null;
          }}
        />
      }
      label={t('chat.multiModel.selectedModels', { count: replyModels.length })}
      onPress={onPress}
    >
      <Composer.Clear
        accessibilityLabel={t('chat.multiModel.clear')}
        disabled={disabled}
        onPress={onClearReplyModels}
        testID="composer-reply-models-clear"
      />
    </ComposerModelPill>
  );
}
