import { memo } from 'react';

import type { ResolvedCitationText } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { CodePart } from './CodePart';
import { CompactionAnchorPart } from './CompactionAnchorPart';
import { CompactPart } from './CompactPart';
import { ErrorPart } from './ErrorPart';
import { FilePart } from './FilePart';
import type { MessagePartRenderMode } from './MessageParts';
import { ReasoningPart } from './ReasoningPart';
import { SourceUrlPart } from './SourceUrlPart';
import { TextPart } from './TextPart';
import { MessageWebSearchContext } from './tools/MessageWebSearchContext';
import { ToolPartRenderer } from './tools/ToolPartRenderer';
import { isToolMessagePart, isWebSearchToolPart } from './tools/toolPartState';
import { TranslationPart } from './TranslationPart';
import { UnknownPart } from './UnknownPart';

type MessagePartRendererProps = {
  sessionId?: string;
  partId?: string;
  messageId?: string;
  isStreaming: boolean;
  messageParts?: readonly CherryMessagePart[];
  part: CherryMessagePart;
  renderMode?: MessagePartRenderMode;
  resolvedText?: ResolvedCitationText;
};

export const MessagePartRenderer = memo(function MessagePartRenderer({
  isStreaming,
  sessionId,
  partId,
  messageId,
  messageParts,
  part,
  renderMode = 'markdown',
  resolvedText,
}: MessagePartRendererProps) {
  if (isToolMessagePart(part)) {
    const content = (
      <ToolPartRenderer messageId={messageId} part={part} partId={partId} sessionId={sessionId} />
    );
    // The reply editor also uses these parts with its own immutable source snapshot.
    return messageParts && isWebSearchToolPart(part) ? (
      <MessageWebSearchContext value={messageParts}>{content}</MessageWebSearchContext>
    ) : (
      content
    );
  }

  switch (part.type) {
    case 'data-compaction-anchor':
      return <CompactionAnchorPart data={part.data} />;
    case 'text':
      return (
        <TextPart
          isStreaming={isStreaming && part.state !== 'done'}
          messageId={messageId}
          part={part}
          renderMode={renderMode}
          resolvedText={resolvedText}
        />
      );
    case 'reasoning':
      return (
        <ReasoningPart
          isStreaming={isStreaming && part.state === 'streaming'}
          part={part}
          partId={partId}
          source={sessionId && messageId && partId ? { sessionId, messageId, partId } : undefined}
        />
      );
    case 'data-code':
      return <CodePart isStreaming={isStreaming} part={part} />;
    case 'data-compact':
      return <CompactPart isStreaming={isStreaming} part={part} />;
    case 'data-error':
      return <ErrorPart messageId={messageId} part={part} />;
    case 'data-translation':
      return <TranslationPart isStreaming={isStreaming} part={part} />;
    case 'data-video':
      return null;
    case 'file':
      return <FilePart part={part} />;
    case 'source-document':
      return null;
    case 'source-url':
      return <SourceUrlPart part={part} />;
    case 'step-start':
      return null;
    default:
      return <UnknownPart />;
  }
}, areMessagePartRendererPropsEqual);

function usesMessageStreaming(part: CherryMessagePart, mode?: MessagePartRenderMode) {
  switch (part.type) {
    case 'text':
      return mode !== 'plainText' && part.state !== 'done';
    case 'reasoning':
      return part.state === 'streaming';
    case 'data-code':
    case 'data-compact':
    case 'data-translation':
      return true;
    default:
      return false;
  }
}

function areMessagePartRendererPropsEqual(
  previous: MessagePartRendererProps,
  next: MessagePartRendererProps,
) {
  if (
    previous.sessionId !== next.sessionId ||
    previous.partId !== next.partId ||
    previous.messageId !== next.messageId ||
    previous.part !== next.part ||
    previous.renderMode !== next.renderMode ||
    (previous.isStreaming !== next.isStreaming && usesMessageStreaming(next.part, next.renderMode))
  ) {
    return false;
  }

  return next.renderMode === 'plainText'
    ? previous.resolvedText?.plainText === next.resolvedText?.plainText
    : previous.resolvedText?.markdown === next.resolvedText?.markdown;
}
