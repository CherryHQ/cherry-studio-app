import { useCallback, useMemo, useState } from 'react';

import type {
  ModelPickerModelItem,
  ModelPickerMultiSelect,
} from '@/frontend/components/ModelPicker';
import { MAX_PARALLEL_ANSWERS } from '@/shared/contracts/agent';
import type { UniqueModelId } from '@/shared/data/types/model';

/** Asking one model is the ordinary send; the multi-select mode exists to ask several. */
const MIN_PARALLEL_MODELS = 2;

/**
 * The composer's model sheet. Single selection sets the conversation's model.
 * Multi-select applies to sends from this composer until the user exits it.
 */
export function useChatInputModelPicker({
  agentId,
  agentModelAnswersInParallel,
  replyModels,
  selectedModelId,
  sessionKey,
  selectModel,
  setReplyModels,
}: {
  agentId?: string;
  /** Whether the conversation's single model can answer alongside others. */
  agentModelAnswersInParallel: boolean;
  replyModels: readonly UniqueModelId[] | null;
  /** The conversation's single model. */
  selectedModelId: UniqueModelId | null;
  sessionKey?: string | number;
  selectModel: (modelId: UniqueModelId) => void;
  setReplyModels: (models: readonly UniqueModelId[] | null) => void;
}) {
  const [picker, setPicker] = useState<{
    sessionKey: typeof sessionKey;
    open: boolean;
    models: readonly UniqueModelId[] | null;
  }>();
  const current = picker?.sessionKey === sessionKey ? picker : undefined;
  const isOpen = current?.open ?? false;
  // Non-null in multi-select mode, including a partial choice with fewer than two models.
  const pickerModels = current?.models ?? null;
  const open = useCallback(() => {
    setPicker({ sessionKey, open: true, models: replyModels });
  }, [replyModels, sessionKey]);
  const close = useCallback(() => {
    setPicker((previous) =>
      previous?.sessionKey === sessionKey && previous?.open
        ? { ...previous, open: false }
        : previous,
    );
  }, [sessionKey]);
  const select = useCallback(
    (item: ModelPickerModelItem) => {
      if (pickerModels) {
        const next = pickerModels.includes(item.modelId)
          ? pickerModels.filter((modelId) => modelId !== item.modelId)
          : pickerModels.length < MAX_PARALLEL_ANSWERS
            ? [...pickerModels, item.modelId]
            : pickerModels;
        setPicker({ sessionKey, open: isOpen, models: next });
        setReplyModels(next.length >= MIN_PARALLEL_MODELS ? next : null);
        return;
      }
      close();
      setReplyModels(null);
      if (agentId) selectModel(item.modelId);
    },
    [agentId, close, isOpen, pickerModels, selectModel, sessionKey, setReplyModels],
  );
  const multiSelect = useMemo<ModelPickerMultiSelect>(
    () => ({
      enabled: pickerModels !== null,
      onEnabledChange: (enabled) => {
        const models = enabled
          ? selectedModelId && agentModelAnswersInParallel
            ? [selectedModelId]
            : []
          : null;
        setPicker({ sessionKey, open: isOpen, models });
        if (!enabled) setReplyModels(null);
      },
      selectedModelIds: pickerModels ?? [],
      maxCount: MAX_PARALLEL_ANSWERS,
    }),
    [
      agentModelAnswersInParallel,
      isOpen,
      pickerModels,
      selectedModelId,
      sessionKey,
      setReplyModels,
    ],
  );
  return { close, isOpen, multiSelect, open, select };
}
