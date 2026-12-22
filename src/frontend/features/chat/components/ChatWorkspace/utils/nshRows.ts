import type { NshTranscriptRow } from '@cherrystudio/ui/components';
import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';
import type { TFunction } from 'i18next';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import type { MessageListItem } from '@/frontend/components/Message';
import {
  findLatestActivityPart,
  getBuiltInToolLookupName,
  getToolActivityStatusKey,
  getToolActivityTitle,
  nestedToolActivity,
  messageQuoteFields,
  messagePartVisibility,
  processPresentation,
  partitionUserMessageParts,
  getToolDisplayState,
  getToolName,
  isToolMessagePart,
  selectAssistantBodyTextParts,
} from '@/frontend/components/Message/body';
import { answerBlocks } from '@/frontend/components/Message/interactive/text';
import { subagentStatus, type useSubagents } from '@/frontend/components/Subagent';
import {
  resolveMessageCitations,
  stripInternalCitationTokens,
} from '@/frontend/utils/messageCitations';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { getConversationToolTitle } from '../../conversationToolTitle';
import type { ChatMessageRowState } from '../context/ChatMessageRowContext';
import { formatMessageCreatedAt } from '../messageTimestamps';
type Meta = NonNullable<NshTranscriptRow['meta']>;
type Subagents = ReturnType<typeof useSubagents>;
type Previews = Readonly<Record<number, string>>;
type Step = NonNullable<Meta['process']>[number];

function progressLabel(
  message: MessageListItem,
  visibility: ReturnType<typeof messagePartVisibility> | undefined,
  t: TFunction,
) {
  if (message.status === 'error') {
    const error = message.data.parts?.find((part) => part.type === 'data-error');
    switch (error?.data.code) {
      case 'MESSAGE_UNREADABLE':
        return t('chat.errorPart.unreadable.title');
      case 'PERSISTENCE_FAILED':
        return t('chat.errorPart.notSaved.title');
      case 'INTERRUPTED':
        return t('chat.errorPart.interrupted.title');
      default:
        return t(aiFailureReasonTitleKey(error?.data.reasonCode) ?? 'chat.backgroundReply.failed');
    }
  }
  if (visibility?.isStoppedWithoutAnswer) return t('chat.message.stopped');
  if (!visibility?.isWaitingForResponse) return;
  return t('chat.backgroundReply.thinking');
}

export function managedTranscriptFile(part?: CherryMessagePart) {
  if (part?.type !== 'file') return;
  const id = readCherryMeta(part)?.fileEntryId;
  return id ? FileEntryIdSchema.safeParse(id).data : undefined;
}

type Thumbnails = Readonly<Record<string, string | undefined>>;

function fileLabels(
  message: MessageListItem,
  t: TFunction,
  showFiles: boolean,
  thumbnails?: Thumbnails,
) {
  const items =
    message.role === 'user'
      ? partitionUserMessageParts(message).attachments
      : (message.data.parts?.flatMap((part, index) =>
          part.type === 'file' ? [{ part, index }] : [],
        ) ?? []);
  const files = items.flatMap(({ part, index }) => {
    const image = part.mediaType.toLowerCase().startsWith('image/');
    if (!image && !showFiles) return [];
    const entryId = image && thumbnails && managedTranscriptFile(part);
    return [
      {
        index,
        image,
        thumbnail: entryId ? thumbnails?.[entryId] : undefined,
        label: part.filename?.trim() || t(image ? 'chat.attachments.image' : 'chat.media.file'),
      },
    ];
  });
  return files.length ? files : undefined;
}

function stepLabel(
  t: TFunction,
  message: MessageListItem,
  part: CherryMessagePart,
  index: number,
  subagents?: Subagents,
  previews?: Previews,
): Step {
  if (part.type === 'reasoning') {
    const running =
      message.status === 'pending' &&
      part.state === 'streaming' &&
      findLatestActivityPart(message.data.parts ?? []) === part;
    return {
      index,
      reasoning: true,
      preview: previews?.[index],
      label: t(running ? 'chat.reasoningStatus.thinking' : 'chat.reasoningStatus.thought'),
    };
  }
  if (!isToolMessagePart(part)) return { index, label: t('chat.process.title') };
  const task = subagents?.tasks.find(
    (task) => task.originId === message.id && task.callId === part.toolCallId,
  );
  if (task) {
    return {
      index,
      label: task.description,
      status: t(subagentStatus(task, subagents?.waiting).label),
    };
  }
  const pending = message.status === 'pending';
  const nested =
    pending && getToolDisplayState(part) === 'running' ? nestedToolActivity(part, t) : undefined;
  const label =
    nested?.title ??
    getToolActivityTitle(part, t) ??
    getConversationToolTitle(getBuiltInToolLookupName(part) ?? getToolName(part), t);
  return { index, label, status: t(getToolActivityStatusKey(part, pending)) };
}

/** Only send display summaries. Full tool results and complete phases stay with their owner. */
function assistantBody(
  message: MessageListItem,
  input: readonly CherryMessagePart[],
  autoCollapse: boolean,
  t: TFunction,
  subagents?: Subagents,
  previews?: Previews,
) {
  const {
    parts,
    bodyTextParts,
    process: activity,
    partition,
  } = selectAssistantBodyTextParts(input);
  const process = activity.filter(({ part }) => part.type !== 'data-code');
  const citations = resolveMessageCitations(
    parts,
    message.data.citationSources,
    'reference',
    undefined,
    message.status === 'pending',
  );
  const blocks = bodyTextParts.map(({ part, index }) => ({
    index,
    text: stripInternalCitationTokens(
      citations.textByPartIndex.get(index)?.markdown ?? part.text,
      'markdown',
    ),
  }));
  if (activity.length !== process.length) {
    for (const { index, part } of activity) {
      if (part.type === 'data-code')
        blocks.push({
          index,
          text: createCodeBlockMarkdown(part.data.content, part.data.language),
        });
    }
    blocks.sort((a, b) => a.index - b.index);
  }
  const text = blocks.map((block) => block.text).join('\n\n');
  const steps = process.map(({ part, index }) =>
    stepLabel(t, message, part, index, subagents, previews),
  );
  const tools = process.filter(({ part }) => isToolMessagePart(part)).length;
  const summary = steps.length
    ? processPresentation(message, process, tools, autoCollapse, t)
    : undefined;
  const visibility = messagePartVisibility(message, parts, partition);
  return {
    text,
    process: steps.length ? steps : undefined,
    visibility,
    processExpanded: summary?.expanded,
    processTitle: summary
      ? [summary.title, summary.elapsed].filter(Boolean).join(' · ')
      : undefined,
    sources: visibility.showSources ? t('chat.sources.title') : undefined,
  };
}

type RowOptions = {
  state?: ChatMessageRowState;
  subagents?: Subagents;
  thumbnails?: Thumbnails;
  previews?: Previews;
};

function needsInteractiveRow(message: MessageListItem) {
  if (message.branch || message.questionBranch) return true;
  if (message.role === 'user')
    return Boolean(
      messageQuoteFields(message)?.quotes?.length ||
      Object.keys(message.data.attachmentReports ?? {}).length,
    );
  return (
    !message.imageGeneration && !!message.data.parts && answerBlocks(message.data.parts).length > 0
  );
}

export function createNshRowProjector(t: TFunction, autoCollapse = true) {
  // The conversation source shares unchanged display objects across stream snapshots.
  const cache = new WeakMap<MessageListItem, RowOptions & { row: NshTranscriptRow }>();
  return (
    message: MessageListItem,
    { state, subagents, thumbnails, previews }: RowOptions = {},
  ): NshTranscriptRow => {
    if (message.role === 'system') throw new Error('System events require the standard transcript');
    const cached = cache.get(message);
    if (cached?.row.meta?.inline && cached.state?.attachments === state?.attachments)
      return cached.row;
    // Message content is immutable. Source-owned attachments can arrive independently.
    if (
      state?.attachments?.length ||
      ((!cached || cached.row.meta?.inline) && needsInteractiveRow(message))
    ) {
      const row: NshTranscriptRow = {
        id: message.id,
        role: message.role,
        pending: message.status === 'pending',
        text: '',
        details: false,
        meta: { inline: true },
      };
      cache.set(message, { row, state });
      return row;
    }
    const footer =
      state?.showsDisclaimer && message.status !== 'pending'
        ? t('chat.input.disclaimer')
        : undefined;
    const agents =
      subagents?.tasks.length && message.data.parts?.some(isToolMessagePart)
        ? subagents
        : undefined;
    if (
      cached &&
      cached.row.footer === footer &&
      cached.state === state &&
      cached.thumbnails === thumbnails &&
      cached.previews === previews &&
      cached.subagents === agents
    )
      return cached.row;
    const parts = message.data.parts ?? [];
    const assistant =
      message.role === 'assistant'
        ? assistantBody(message, parts, autoCollapse, t, agents, previews)
        : undefined;
    const text =
      assistant?.text ??
      parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    const status = progressLabel(message, assistant?.visibility, t);
    const meta: Meta = {
      time: state?.showsTimestamp ? formatMessageCreatedAt(message.createdAt) : undefined,
      failed: message.status === 'error' || undefined,
      files: fileLabels(message, t, assistant?.visibility.showFiles ?? true, thumbnails),
      process: assistant?.process,
      processTitle: assistant?.processTitle,
      processExpanded: assistant?.processExpanded,
      sources: assistant?.sources,
    };
    const processIndices = new Set(meta.process?.map((step) => step.index));
    const row: NshTranscriptRow = {
      id: message.id,
      role: message.role,
      text,
      pending: message.status === 'pending',
      status,
      footer,
      meta: Object.values(meta).some((value) => value !== undefined) ? meta : undefined,
      details: Boolean(
        (!text && !status && !meta.files && !meta.process && !meta.sources) ||
        message.status === 'error' ||
        message.inputFileEntryIds?.length ||
        parts.some((part, index) => {
          if (processIndices.has(index)) return false;
          if (part.type === 'text') return message.role === 'assistant' && part.text.includes('![');
          return !['step-start', 'file', 'source-url', 'data-code'].includes(part.type);
        }),
      ),
    };
    cache.set(message, { row, state, subagents: agents, thumbnails, previews });
    return row;
  };
}
