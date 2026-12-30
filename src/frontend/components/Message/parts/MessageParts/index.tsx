import { ContextMenuExclusion, MessagePart, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useMemo, type ReactNode } from 'react';

import { useFileOcrActive } from '@/frontend/hooks/file';
import { useI18n } from '@/frontend/i18n';
import { resolveMessageCitations } from '@/frontend/utils/messageCitations';
import { imageParamsAspectRatio } from '@/shared/utils/imageGenerationParams';

import type { MessageListItem } from '../../types';
import { GeneratedFileStrip } from '../GeneratedFileStrip';
import { GoogleSearchSuggestions } from '../GoogleSearchSuggestions';
import { MessagePartRenderer } from '../MessagePartRenderer';
import { omitGeneratedImageReferences } from '../omitGeneratedImageReferences';
import { partitionMessageParts } from '../partitionMessageParts';
import { ProcessGroupPart } from '../ProcessGroupPart';
import { ReasoningDetailProvider } from '../ReasoningPart';
import { SourceGroup } from '../SourceGroup';
import {
  MessageWebSearchContext,
  useMessageWebSearchStore,
} from '../tools/MessageWebSearchContext';

type MessagePartsProps = {
  activity?: ReactNode;
  message: MessageListItem;
  renderMode?: MessagePartRenderMode;
};

export type MessagePartRenderMode = 'markdown' | 'plainText';

function getMessagePartKey(
  message: MessageListItem,
  part: NonNullable<MessageListItem['data']['parts']>[number],
  index: number,
) {
  return message.data.partKeys?.[index] ?? `${message.id}-${part.type}-${index}`;
}

export function MessageParts({ message, activity, renderMode = 'markdown' }: MessagePartsProps) {
  const { t } = useI18n();
  const parts = useMemo(
    () => omitGeneratedImageReferences(message.data.parts ?? []),
    [message.data.parts],
  );
  const webSearchStore = useMessageWebSearchStore(parts);
  const isSettled = message.status !== 'pending';
  const isStreaming = !isSettled;
  const isStreamingMarkdown = isStreaming && renderMode === 'markdown';
  // Parts keep their identity across renders (see the projection cache), so the
  // resolved text and source-number map stay stable for their consumers too.
  const citations = useMemo(
    () =>
      resolveMessageCitations(
        parts,
        message.data.citationSources,
        'display',
        undefined,
        isStreamingMarkdown,
      ),
    [parts, message.data.citationSources, isStreamingMarkdown],
  );

  const { boundaries, body, dispatches, files, process } = useMemo(
    () => partitionMessageParts(parts),
    [parts],
  );
  const processItems = process.map(({ index, part }) => ({
    index,
    key: getMessagePartKey(message, part, index),
    part,
  }));
  const hasContent =
    Boolean(activity) ||
    boundaries.length > 0 ||
    body.length > 0 ||
    dispatches.length > 0 ||
    process.length > 0;
  // Initial connection feedback ends when the reply has visible content, including process.
  const isWaitingForResponse = message.role === 'assistant' && isStreaming && !hasContent;
  const isStoppedWithoutAnswer =
    message.role === 'assistant' &&
    message.status === 'paused' &&
    body.length === 0 &&
    dispatches.length === 0 &&
    files.length === 0;
  const showSources =
    isSettled &&
    (parts.some((part) => part.type === 'source-url') ||
      message.data.citationSources?.some((source) => source.url));
  const searchSuggestions = isSettled
    ? parts.flatMap((part, index) =>
        part.type === 'data-search-suggestions' ? [{ index, part }] : [],
      )
    : [];
  const sourceGroup = showSources ? (
    <SourceGroup
      citationNumberBySourceId={citations.sourceNumberById}
      parts={parts}
      additionalSources={message.data.citationSources}
    />
  ) : null;
  const searchSuggestionViews = searchSuggestions.map(({ index, part }) => (
    <GoogleSearchSuggestions key={getMessagePartKey(message, part, index)} html={part.data.html} />
  ));
  const initialImageAspectRatio = message.imageGeneration
    ? imageParamsAspectRatio(message.imageGeneration.paramValues)
    : undefined;

  const content = (
    <ReasoningDetailProvider items={processItems} key={message.id} message={message}>
      {hasContent || (isSettled && parts.length > 0) ? (
        <ContentStack gap="group">
          {boundaries.map(({ index, part }) => (
            <MessagePartRenderer
              isStreaming={isStreaming}
              key={getMessagePartKey(message, part, index)}
              part={part}
            />
          ))}
          {process.length > 0 ? (
            <ContextMenuExclusion>
              <ProcessGroupPart
                key={message.id}
                citationText={citations.textByPartIndex}
                items={processItems}
                message={message}
                messageParts={parts}
                renderMode={renderMode}
              />
            </ContextMenuExclusion>
          ) : null}
          {activity ? <ContextMenuExclusion>{activity}</ContextMenuExclusion> : null}
          {body.map((item, bodyIndex) => {
            const partId = getMessagePartKey(message, item.part, item.index);
            // Saving a reply can replace live part IDs. Keep each answer slot mounted
            // within this message so its native text stays visible during that handoff.
            const key =
              message.role === 'assistant' && item.part.type === 'text'
                ? `answer:${bodyIndex}`
                : `part:${partId}`;
            return item.part.type === 'file' ? (
              <GeneratedFileStrip
                initialImageAspectRatio={initialImageAspectRatio}
                key={key}
                part={item.part}
                partKey={partId}
              />
            ) : (
              <MessagePartRenderer
                isStreaming={isStreaming}
                key={key}
                messageId={message.id}
                answerKey={
                  message.role === 'assistant' &&
                  !message.imageGeneration &&
                  item.part.type === 'text'
                    ? key
                    : undefined
                }
                part={item.part}
                partId={partId}
                sessionId={message.agentSessionId}
                renderMode={renderMode}
                resolvedText={citations.textByPartIndex.get(item.index)}
              />
            );
          })}
          {sourceGroup || searchSuggestionViews.length > 0 ? (
            <ContextMenuExclusion>
              {sourceGroup && searchSuggestionViews.length > 0 ? (
                <ContentStack gap="tight">
                  {sourceGroup}
                  {searchSuggestionViews}
                </ContentStack>
              ) : (
                (sourceGroup ?? searchSuggestionViews)
              )}
            </ContextMenuExclusion>
          ) : null}
          {/* Downloadable files and completed desktop task dispatches collect in the message footer.
        Images stay in the body as soon as their file part arrives. */}
          {(isSettled && files.length > 0) || dispatches.length > 0 ? (
            <ContentStack gap="compact">
              {isSettled && files.length > 0 ? (
                <GeneratedFileStrip
                  parts={files}
                  partKeys={files.map((part) =>
                    getMessagePartKey(message, part, parts.indexOf(part)),
                  )}
                />
              ) : null}
              {dispatches.map((item) => {
                const partId = getMessagePartKey(message, item.part, item.index);
                return (
                  <MessagePartRenderer
                    isStreaming={isStreaming}
                    key={`part:${partId}`}
                    messageId={message.id}
                    part={item.part}
                    partId={partId}
                    sessionId={message.agentSessionId}
                    renderMode={renderMode}
                    resolvedText={citations.textByPartIndex.get(item.index)}
                  />
                );
              })}
            </ContentStack>
          ) : null}
        </ContentStack>
      ) : null}
      {isWaitingForResponse ? (
        message.switchingModelName ? (
          <MessagePart.Pending
            accessibilityLabel={t('chat.message.switchingModel', {
              name: message.switchingModelName,
            })}
            reason={t('chat.message.switchingModel', {
              name: message.switchingModelName,
            })}
          />
        ) : message.inputFileEntryIds ? (
          <PendingInputReply fileEntryIds={message.inputFileEntryIds} />
        ) : (
          <MessagePart.Pending accessibilityLabel={t('chat.message.waitingForResponse')} />
        )
      ) : null}
      {isStoppedWithoutAnswer ? (
        <MessagePart.Status testID="chat-message-stopped">
          <Typography.Description>{t('chat.message.stopped')}</Typography.Description>
        </MessagePart.Status>
      ) : null}
    </ReasoningDetailProvider>
  );
  return <MessageWebSearchContext value={webSearchStore}>{content}</MessageWebSearchContext>;
}

/** Names local attachment work, such as scan recognition, that delays the first token. */
function PendingInputReply({ fileEntryIds }: { fileEntryIds: readonly string[] }) {
  const { t } = useI18n();
  const recognizing = useFileOcrActive(fileEntryIds);
  return (
    <MessagePart.Pending
      accessibilityLabel={t('chat.message.waitingForResponse')}
      reason={recognizing ? t('chat.message.recognizingText') : undefined}
    />
  );
}
