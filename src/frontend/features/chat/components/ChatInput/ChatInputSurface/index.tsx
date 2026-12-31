import {
  Composer,
  type ComposerInputProps,
  type ComposerSendProps,
} from '@cherrystudio/ui/components';
import { type ComponentProps, type PropsWithChildren, type ReactNode, useCallback } from 'react';

import {
  ComposerEditor,
  ComposerEditorAccessories,
  ComposerSurface,
  useComposerSurface,
} from '@/frontend/components/Composer';
import { usePreference } from '@/frontend/data/hooks';
import type { AgentSessionSnapshot } from '@/shared/contracts/agent';

import { ChatInputPrimaryAction } from '../../../voice/ChatInputPrimaryAction';
import { DictationVoiceOverlay } from '../../../voice/DictationVoiceOverlay';
import { useDictation } from '../../../voice/useDictation';
import { useDictationAvailability } from '../../../voice/useDictationAvailability';
import { ContextUsageRing } from '../components/ContextUsageRing';
import type { ContextUsage } from '../utils/contextUsage';

/** A drafted follow-up can be admitted while Pi continues its current answer. */
export function ChatInputComposer(
  props: Omit<ComponentProps<typeof ComposerSurface>, 'allowFollowUp'>,
) {
  return <ComposerSurface {...props} allowFollowUp />;
}

export function ChatInputAccessories({ children }: PropsWithChildren) {
  return <ComposerEditorAccessories testID="chat-composer">{children}</ComposerEditorAccessories>;
}

type ChatInputSurfaceProps = {
  contextUsage?: ContextUsage;
  contextUsageSessionId?: string;
  contextUsageMessageId?: string;
  contextStatus?: AgentSessionSnapshot['contextStatus'];
  onCompactContext?: () => Promise<'compacted' | 'unchanged' | 'unavailable'>;
  compactDisabled?: boolean;
  leadingAction?: ReactNode;
  secondaryAction?: ReactNode;
  trailingAction?: ReactNode;
  onLinkPress?: ComposerInputProps['onLinkPress'];
  placeholder?: string;
  attachmentMode?: 'images' | 'text-only';
  /** Voice input takes the send slot while there is nothing to send. */
  dictation?: boolean;
};

export function ChatInputSurface({ dictation = false, ...props }: ChatInputSurfaceProps) {
  return dictation ? <DictationChatInputSurface {...props} /> : <ChatInputLayout {...props} />;
}

/**
 * Dictation keeps the composer untouched and hands live recording + wave feedback to the
 * standalone full-screen `DictationVoiceOverlay`, committing recognized text back into the draft.
 */
function DictationChatInputSurface(props: Omit<ChatInputSurfaceProps, 'dictation'>) {
  const dictation = useDictation();
  const canDictate = useDictationAvailability();
  const { state } = dictation;
  const { streaming } = useComposerSurface();
  const occluded = state !== 'idle';
  const renderPrimary = useCallback(
    (send: ReactNode) => (
      <ChatInputPrimaryAction
        canDictate={canDictate}
        dictation={dictation}
        occluded={occluded}
        send={send}
        streaming={streaming}
      />
    ),
    [canDictate, dictation, occluded, streaming],
  );

  return (
    <>
      {state !== 'idle' ? (
        <DictationVoiceOverlay
          level={dictation.level}
          onCancel={dictation.cancel}
          onStop={dictation.stop}
          state={state}
        />
      ) : null}
      <ChatInputLayout {...props} renderPrimary={renderPrimary} />
    </>
  );
}

function ChatInputLayout({
  contextUsage,
  contextUsageSessionId,
  contextUsageMessageId,
  contextStatus,
  onCompactContext,
  compactDisabled,
  leadingAction,
  secondaryAction,
  trailingAction,
  onLinkPress,
  placeholder,
  attachmentMode = 'images',
  renderPrimary,
}: Omit<ChatInputSurfaceProps, 'dictation'> & Pick<ComposerSendProps, 'renderPrimary'>) {
  const [submitOnReturn] = usePreference('chat.input.enter_to_send');
  const { streaming, submit } = useComposerSurface();
  const ring = contextUsage ? (
    <ContextUsageRing
      key={JSON.stringify([contextUsageSessionId, contextUsageMessageId])}
      usage={contextUsage}
      contextStatus={contextStatus}
      onCompact={onCompactContext}
      compactDisabled={compactDisabled ?? streaming}
      testID="chat-context-usage"
    />
  ) : null;
  return (
    <ComposerEditor
      attachmentMode={attachmentMode}
      onLinkPress={onLinkPress}
      onReturnSubmit={submit}
      placeholder={placeholder}
      submitOnReturn={submitOnReturn}
      testID="chat-composer"
    >
      <Composer.EditorLeading reserveSpace>{leadingAction}</Composer.EditorLeading>
      <Composer.EditorSecondary>{secondaryAction}</Composer.EditorSecondary>
      <Composer.EditorTrailing>
        {trailingAction ? (
          <Composer.EditorSecondary>{trailingAction}</Composer.EditorSecondary>
        ) : null}
        {ring ? <Composer.EditorSecondary>{ring}</Composer.EditorSecondary> : null}
        <Composer.Send
          renderPrimary={renderPrimary}
          stopTestID="chat-composer-stop"
          testID="chat-composer-send"
        />
      </Composer.EditorTrailing>
    </ComposerEditor>
  );
}
