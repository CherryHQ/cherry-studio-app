import type { NshTranscriptRow } from '@cherrystudio/ui/components';
import { normalizeLatexDelimiters } from '@cherrystudio/ui/markdown';

import type { MessageListItem } from '@/frontend/components/Message';
import {
  attachmentNotices,
  compactionMarker,
  messageProcessItems,
  isToolMessagePart,
  messagePartVisibility,
  omitGeneratedImageReferences,
  partitionMessageParts,
  partitionUserMessageParts,
  scheduledRunReportLabel,
} from '@/frontend/components/Message/body';
import {
  answerBlocks,
  answerLabels,
  cardScope,
  completedCardSummary,
  interruptedSummary,
  projectAnswer,
  replaceAnswerText,
} from '@/frontend/components/Message/interactive/text';
import type { LocaleFormat, Translate } from '@/frontend/i18n';
import {
  resolveMessageCitations,
  stripInternalCitationTokens,
} from '@/frontend/utils/messageCitations';
import type { FileEntryId } from '@/shared/data/types/file';
import { getScheduledRunReportOnlyPart } from '@/shared/data/types/scheduledRunReport';
import { readCherryMeta } from '@/shared/data/types/uiParts';
import { imageParamsAspectRatio } from '@/shared/utils/imageGenerationParams';

import type { ChatMessageRowState } from '../context/ChatMessageRowContext';

export type NshCardSource = { key: string; scope: string; source: string; sessionId: string };
export type NshAttachment = {
  name: string;
  entryId?: FileEntryId;
  remote?: NonNullable<ChatMessageRowState['attachments']>[number];
};
export type NshMessageParts = {
  items: ReturnType<typeof messageProcessItems>;
  parts: NonNullable<MessageListItem['data']['parts']>;
  citations: ReturnType<typeof resolveMessageCitations>;
  tools: ReturnType<typeof messageProcessItems>;
};
type Content = {
  row: NshTranscriptRow;
  attachments?: NshAttachment[];
  cards?: NshCardSource[];
  activity?: NshMessageParts;
  failure?: Extract<NshMessageParts['parts'][number], { type: 'data-error' }>;
};

export function nshMessageContent(
  message: MessageListItem,
  state: ChatMessageRowState,
  t: Translate,
  format: LocaleFormat,
  sessionId?: string,
): Content {
  const { role, status, data } = message;
  const pending = status === 'pending';
  if (role === 'system') return { row: { role, text: '' } };
  const resources: NshAttachment[] =
    state.attachments?.map((remote) => ({ name: remote.name, remote })) ?? [];
  function withResources(row: NshTranscriptRow): Content {
    return { row: { ...row, files: resources.map((item) => item.name) }, attachments: resources };
  }
  const addFile = (part: Extract<NonNullable<typeof data.parts>[number], { type: 'file' }>) => {
    resources.push({
      name: part.filename || part.mediaType,
      entryId: readCherryMeta(part)?.fileEntryId as FileEntryId | undefined,
    });
  };
  if (role === 'user') {
    const marker = getScheduledRunReportOnlyPart(role, data.parts);
    if (marker)
      return {
        row: { role: 'system', text: '', notices: [scheduledRunReportLabel(marker.data, t)] },
      };
    const { attachments, bodyMessage } = partitionUserMessageParts(message);
    if (!resources.length) for (const { part } of attachments) addFile(part);
    return withResources({
      role,
      attachmentNotices: state.attachments?.length ? undefined : attachmentNotices(attachments, t),
      text: (bodyMessage?.data.parts ?? [])
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n'),
    });
  }

  // Only the local block provider grants an interactive scope. Preserve the
  // same part/block identity as the standard reader and its saved inputs.
  const input = data.parts ?? [];
  const interactive =
    sessionId && status === 'success' && !message.imageGeneration ? answerBlocks(input) : [];
  const replacements =
    !interactive.length &&
    !message.imageGeneration &&
    input.some((part) => part.type === 'text' && /openui-lang/i.test(part.text))
      ? projectAnswer(
          input,
          message.id,
          { sessionId: message.agentSessionId, labels: answerLabels(t, format) },
          'markdown',
        ).replacements
      : undefined;
  const parts = omitGeneratedImageReferences(replaceAnswerText(input, replacements));
  const partition = partitionMessageParts(parts);
  const { isWaitingForResponse, isStoppedWithoutAnswer, showSources } = messagePartVisibility(
    message,
    parts,
    partition,
  );
  const citations = resolveMessageCitations(
    parts,
    data.citationSources,
    'export',
    undefined,
    pending,
  );
  const notices: string[] = [];
  const cards: NshCardSource[] = [];
  const inlineFiles = new Set<number>();
  const blocks: NonNullable<NshTranscriptRow['sections']> = [];
  let failure: Content['failure'];
  const tools: NshMessageParts['tools'] = [];
  const items = messageProcessItems(message, partition.process);
  for (const { part, index } of [...partition.boundaries, ...partition.body]) {
    if (part.type === 'text') {
      const group = interactive.find((item) => item.index === index);
      if (sessionId && group) {
        const labels = answerLabels(t, format);
        for (const block of group.blocks) {
          if (block.kind === 'markdown') {
            if (block.markdown.trim())
              blocks.push(stripInternalCitationTokens(block.markdown, 'markdown'));
            continue;
          }
          const scope = cardScope(sessionId, message.id, group.partKey, block.key);
          const fallback =
            (!block.pending && completedCardSummary(block.source, scope, labels)) ||
            interruptedSummary(block.source, labels.incomplete);
          if (block.pending) {
            blocks.push(fallback);
            continue;
          }
          const key = 'card:' + cards.length;
          cards.push({ key, source: block.source, scope, sessionId });
          blocks.push({ key, fallback });
        }
        continue;
      }
      const resolved = citations.textByPartIndex.get(index);
      blocks.push(stripInternalCitationTokens(resolved?.markdown ?? part.text, 'markdown'));
    } else if (isToolMessagePart(part)) {
      tools.push(...messageProcessItems(message, [{ part, index }]));
      blocks.push({ key: 'activity:' + index, fallback: '' });
    } else if (part.type === 'data-error') {
      failure = part;
    } else if (part.type === 'data-scheduled-run-report') {
      notices.push(scheduledRunReportLabel(part.data, t));
    } else if (part.type === 'data-compaction-anchor') {
      const marker = compactionMarker(part.data, t);
      notices.push(marker.showLabel ? marker.label : '');
    } else if (part.type === 'file') {
      // The shared partition leaves generated images inline and collects documents at the end.
      const remote = state.attachments?.length;
      if (!remote) addFile(part);
      const slot = remote
        ? resources.findIndex((file) => file.remote?.key === data.partKeys?.[index])
        : resources.length - 1;
      const file = resources[slot];
      if (file && (file.entryId || file.remote) && !inlineFiles.has(slot)) {
        inlineFiles.add(slot);
        blocks.push({ key: 'file:' + slot, fallback: file.name });
      }
    }
  }
  if (!pending && !state.attachments?.length) {
    for (const part of partition.files) addFile(part);
  }
  const hasSections =
    cards.length > 0 || inlineFiles.size > 0 || tools.length > 0 || partition.dispatches.length > 0;
  if (hasSections && showSources) blocks.push({ key: 'sources', fallback: '' });
  if (hasSections)
    resources.forEach((file, index) => {
      if (!inlineFiles.has(index)) blocks.push({ key: 'file:' + index, fallback: file.name });
    });
  for (const { part, index } of partition.dispatches) {
    if (!isToolMessagePart(part)) continue;
    tools.push(...messageProcessItems(message, [{ part, index }]));
    blocks.push({ key: 'activity:' + index, fallback: '' });
  }
  return {
    cards,
    failure,
    activity:
      items.length || tools.length || showSources ? { items, parts, citations, tools } : undefined,
    ...withResources({
      initialImageAspectRatio: message.imageGeneration
        ? imageParamsAspectRatio(message.imageGeneration.paramValues)
        : undefined,
      process: items.length > 0,
      sources: !!showSources,
      waiting: isWaitingForResponse,
      showReason: !!message.switchingModelName,
      role,
      pending,
      notices,
      sections: hasSections
        ? blocks.map((item) =>
            typeof item === 'string' ? normalizeLatexDelimiters(item, pending) : item,
          )
        : undefined,
      text: hasSections ? '' : normalizeLatexDelimiters(blocks.join('\n\n'), pending),
      failed: !!failure || status === 'error',
      status:
        failure || status === 'error'
          ? t('chat.backgroundReply.failed')
          : isStoppedWithoutAnswer
            ? t('chat.message.stopped')
            : isWaitingForResponse
              ? message.switchingModelName
                ? t('chat.message.switchingModel', { name: message.switchingModelName })
                : t('chat.message.waitingForResponse')
              : undefined,
    }),
  };
}
