import type { NshTranscriptRow } from '@cherrystudio/ui/components';
import { createCodeBlockMarkdown, normalizeLatexDelimiters } from '@cherrystudio/ui/markdown';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import type { MessageListItem } from '@/frontend/components/Message';
import {
  attachmentNotices,
  getToolActivityTitle,
  getToolDisplayState,
  getToolName,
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

import {
  conversationToolPresentation,
  getConversationToolTitle,
} from '../../conversationToolTitle';
import type { ChatMessageRowState } from '../context/ChatMessageRowContext';

export type NshCardSource = { key: string; scope: string; source: string; sessionId: string };
export type NshAttachment = {
  name: string;
  entryId?: FileEntryId;
  remote?: NonNullable<ChatMessageRowState['attachments']>[number];
};
type Content = { row: NshTranscriptRow; attachments?: NshAttachment[]; cards?: NshCardSource[] };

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
        row: { role: 'system', text: '', steps: [scheduledRunReportLabel(marker.data, t)] },
      };
    const { attachments, bodyMessage } = partitionUserMessageParts(message);
    if (!resources.length) for (const { part } of attachments) addFile(part);
    return withResources({
      role,
      steps: state.attachments?.length
        ? undefined
        : attachmentNotices(attachments, t).map((notice) => notice.text),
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
  const { isWaitingForResponse, isStoppedWithoutAnswer } = messagePartVisibility(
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
  const steps: string[] = [];
  const cards: NshCardSource[] = [];
  const inlineFiles = new Set<number>();
  const blocks: NonNullable<NshTranscriptRow['sections']> = [];
  let failure: string | undefined;
  const body = new Set(partition.body.map(({ index }) => index));
  for (const { part, index } of [
    ...partition.boundaries,
    ...partition.process,
    ...partition.body,
    ...partition.dispatches,
  ]) {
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
      if (body.has(index))
        blocks.push(stripInternalCitationTokens(resolved?.markdown ?? part.text, 'markdown'));
      else steps.push(resolved?.plainText ?? part.text);
    } else if (part.type === 'data-code') {
      blocks.push(createCodeBlockMarkdown(part.data.content, part.data.language));
    } else if (part.type === 'data-compact' || part.type === 'data-translation') {
      blocks.push(part.data.content);
    } else if (part.type === 'reasoning') {
      steps.push(
        t(
          pending && part.state === 'streaming'
            ? 'chat.reasoningStatus.thinking'
            : 'chat.reasoningStatus.thought',
        ),
      );
    } else if (isToolMessagePart(part)) {
      const tool = state.tools?.find((tool) => tool.key === part.toolCallId);
      if (tool) {
        const { title, statusText } = conversationToolPresentation(tool, state.messageState, t);
        steps.push([part.title ?? title, statusText].filter(Boolean).join(' · '));
        continue;
      }
      const title =
        part.title ??
        getToolActivityTitle(part, t) ??
        getConversationToolTitle(getToolName(part), t);
      const progress =
        part.state === 'output-error'
          ? t('chat.tool.callError')
          : getToolDisplayState(part) === 'running'
            ? t(pending ? 'chat.tool.running' : 'chat.tool.unfinished')
            : undefined;
      steps.push([title, progress].filter(Boolean).join(' · '));
    } else if (part.type === 'data-error') {
      const { code, reasonCode } = part.data;
      failure = t(
        code === 'INTERRUPTED'
          ? 'chat.errorPart.interrupted.title'
          : code === 'MESSAGE_UNREADABLE'
            ? 'chat.errorPart.unreadable.title'
            : code === 'PERSISTENCE_FAILED'
              ? 'chat.errorPart.notSaved.title'
              : (aiFailureReasonTitleKey(reasonCode) ?? 'chat.backgroundReply.failed'),
      );
    } else if (part.type === 'data-scheduled-run-report') {
      steps.push(scheduledRunReportLabel(part.data, t));
    } else if (part.type === 'data-compaction-anchor') {
      steps.push(
        t(
          part.data.status === 'compacting'
            ? 'chat.compaction.compacting'
            : 'chat.compaction.compacted_plain',
        ),
      );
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
  const hasSections = cards.length > 0 || inlineFiles.size > 0;
  if (hasSections)
    resources.forEach((file, index) => {
      if (!inlineFiles.has(index)) blocks.push({ key: 'file:' + index, fallback: file.name });
    });
  return {
    cards,
    ...withResources({
      role,
      pending,
      steps,
      sections: hasSections
        ? blocks.map((item) =>
            typeof item === 'string' ? normalizeLatexDelimiters(item, pending) : item,
          )
        : undefined,
      text: hasSections ? '' : normalizeLatexDelimiters(blocks.join('\n\n'), pending),
      failed: !!failure || status === 'error',
      status:
        failure ??
        (status === 'error'
          ? t('chat.backgroundReply.failed')
          : isStoppedWithoutAnswer
            ? t('chat.message.stopped')
            : isWaitingForResponse
              ? message.switchingModelName
                ? t('chat.message.switchingModel', { name: message.switchingModelName })
                : t('chat.message.waitingForResponse')
              : undefined),
    }),
  };
}
