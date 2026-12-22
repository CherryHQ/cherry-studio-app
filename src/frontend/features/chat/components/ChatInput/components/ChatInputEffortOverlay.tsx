import { EffortPicker } from '@cherrystudio/ui/components';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import {
  type ChatInputReasoningEffort,
  getChatInputReasoningEffortOption,
} from '@/frontend/components/Composer/utils/chatInputReasoning';

type ChatInputEffortOverlayProps = {
  children: ReactNode;
  enabled?: boolean;
  onChange: (value: ChatInputReasoningEffort) => void;
  reasoningEffort: ChatInputReasoningEffort;
  reasoningEfforts: readonly ChatInputReasoningEffort[];
  selectionScope: string;
};

function EffortBackHandler({ enabled, onBack }: { enabled: boolean; onBack: () => void }) {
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
  const { t } = useTranslation();
  const options = useMemo(
    () =>
      reasoningEfforts.map((value) => ({
        label: t(getChatInputReasoningEffortOption(value)?.labelKey ?? value),
        value,
      })),
    [reasoningEfforts, t],
  );

  return (
    <EffortPicker
      BackHandler={EffortBackHandler}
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
