import { EffortPicker } from '@cherrystudio/ui/components';
import { type ReactNode, useMemo } from 'react';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import {
  type ChatInputReasoningEffort,
  getChatInputReasoningEffortOption,
} from '@/frontend/components/Composer/utils/chatInputReasoning';
import { useI18n } from '@/frontend/i18n';

type ChatInputEffortOverlayProps = {
  children: ReactNode;
  enabled?: boolean;
  onChange: (value: ChatInputReasoningEffort) => void;
  reasoningEffort: ChatInputReasoningEffort;
  reasoningEfforts: readonly ChatInputReasoningEffort[];
  selectionScope: string;
};

export function ChatInputEffortBackHandler({
  enabled,
  onBack,
}: {
  enabled: boolean;
  onBack: () => void;
}) {
  useFocusedBackPress(onBack, enabled);
  return null;
}

export const ChatInputEffortTrigger = EffortPicker.Trigger;

export function ChatInputEffortOverlay({
  children,
  enabled,
  onChange,
  reasoningEffort,
  reasoningEfforts,
  selectionScope,
}: ChatInputEffortOverlayProps) {
  const { t } = useI18n();
  const options = useMemo(
    () =>
      reasoningEfforts.map((value) => {
        const option = getChatInputReasoningEffortOption(value);
        return { label: option ? t(option.labelKey) : value, value };
      }),
    [reasoningEfforts, t],
  );

  return (
    <EffortPicker
      BackHandler={ChatInputEffortBackHandler}
      enabled={enabled}
      onChange={onChange}
      options={options}
      selectionScope={selectionScope}
      testID="chat-input-effort"
      title={t('chat.reasoning.title')}
      value={reasoningEffort}
    >
      {children}
    </EffortPicker>
  );
}
