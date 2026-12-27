import { NshTranscript } from '@cherrystudio/ui/components';
import { type ComponentProps, useLayoutEffect, useState } from 'react';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';
import {
  type MessageListProps,
  messageKeyExtractor,
  messageListMemory,
} from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';

import type { MessageUsageRenderer } from '../AssistantMessageUsage';
import type { AssistantMessagePresentation } from '../ChatMessage';
import { ChatNshMessage } from '../ChatNshMessage';

type Props = Omit<MessageListProps, 'ref' | 'onReady' | 'renderMessage' | 'extraData'> &
  Pick<
    ComponentProps<typeof NshTranscript>,
    'ref' | 'dockHeight' | 'onFailure' | 'scrollProgress'
  > & {
    assistantPresentation?: AssistantMessagePresentation;
    renderUsage?: MessageUsageRenderer;
    onReady: () => void;
  };

export function ChatNshTranscript(props: Props) {
  const fallback = <ReportFailure onFailure={props.onFailure} />;
  return (
    <ErrorBoundary operation="chat.nsh" fallback={() => fallback}>
      <Reader {...props} />
    </ErrorBoundary>
  );
}

function ReportFailure({ onFailure }: { onFailure: () => void }) {
  useLayoutEffect(onFailure, [onFailure]);
  return null;
}

function Reader({
  dataKey,
  initialScrollTarget,
  messages,
  assistantPresentation,
  renderUsage,
  onTargetRestored,
  onReady,
  ...props
}: Props) {
  const { t } = useI18n();
  const [anchor] = useState(() =>
    dataKey && !initialScrollTarget ? messageListMemory.read(dataKey) : undefined,
  );
  const target =
    typeof initialScrollTarget === 'object' ? initialScrollTarget.messageId : undefined;
  return (
    <NshTranscript
      {...props}
      messages={messages}
      keyExtractor={messageKeyExtractor}
      renderSubscription={(message, bind, bindPart) => (
        <ChatNshMessage
          key={message.id}
          message={message}
          bind={bind}
          bindPart={bindPart}
          presentation={assistantPresentation}
          renderUsage={renderUsage}
        />
      )}
      initialMessageId={target ?? anchor?.key}
      initialOffset={anchor?.offset}
      onReady={(reached) => {
        if (dataKey && target && target === reached)
          onTargetRestored?.({ dataKey, messageId: target });
        onReady();
      }}
      onPosition={(id, offset) => {
        if (dataKey) messageListMemory.write(dataKey, id ? { key: id, offset } : null);
      }}
      scrollToBottom={t('chat.message.scrollToBottom')}
    />
  );
}
