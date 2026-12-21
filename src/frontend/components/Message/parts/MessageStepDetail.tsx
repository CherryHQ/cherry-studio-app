import { MessagePart } from '@cherrystudio/ui/components';

import { resolveMessageCitations } from '@/frontend/utils/messageCitations';

import { getMessagePartKey } from '../body';
import type { MessageListItem } from '../types';
import { MessagePartRenderer } from './MessagePartRenderer';
import { findLatestActivityPart } from './partitionMessageParts';
import { ReasoningDetail } from './ReasoningPart';
import { MessageWebSearchContext, useMessageWebSearchStore } from './tools/MessageWebSearchContext';

/** Open the same deferred data and controls as the standard transcript, without a second summary. */
export function MessageStepDetail({
  message,
  index,
  title,
  onClose,
}: {
  message: MessageListItem;
  index: number;
  title: string;
  onClose: () => void;
}) {
  const parts = message.data.parts ?? [];
  const part = parts[index];
  const search = useMessageWebSearchStore(parts);
  if (!part) return null;
  const partId = getMessagePartKey(message, part, index);
  const isStreaming = message.status === 'pending' && findLatestActivityPart(parts) === part;
  if (part.type === 'reasoning') {
    const source = message.agentSessionId
      ? { sessionId: message.agentSessionId, messageId: message.id, partId }
      : undefined;
    return (
      <ReasoningDetail
        part={part}
        phaseKey={index}
        source={source}
        isStreaming={isStreaming && part.state === 'streaming'}
        onClose={onClose}
      />
    );
  }
  const resolvedText =
    part.type === 'text'
      ? resolveMessageCitations(parts, message.data.citationSources).textByPartIndex.get(index)
      : undefined;
  return (
    <MessagePart.Detail title={title} onClose={onClose} testID="message-step-detail">
      <MessagePart.ToolContent>
        <MessageWebSearchContext value={search}>
          <MessagePartRenderer
            messageId={message.id}
            part={part}
            partId={partId}
            sessionId={message.agentSessionId}
            messageParts={parts}
            resolvedText={resolvedText}
            isStreaming={isStreaming}
          />
        </MessageWebSearchContext>
      </MessagePart.ToolContent>
    </MessagePart.Detail>
  );
}
