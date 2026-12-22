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
import { getProcessDuration } from '@/frontend/utils/messageProcessDuration';
import { getBuiltInToolTitleKey } from '@/shared/data/types/builtInToolTitles';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { messageQuoteLine } from '../../../quotes/MessageQuotePreview';
import { getConversationToolTitle } from '../../conversationToolTitle';
import type { ChatMessageRowState } from '../context/ChatMessageRowContext';
import { formatMessageCreatedAt } from '../messageTimestamps';
import {
  resolveTranslatedText,
  translationFeedbackKey,
} from '../translation/messageTranslationSource';
import type { MessageTranslationState } from '../translation/MessageTranslationStore';

type Meta = NonNullable<NshTranscriptRow['meta']>;
type Subagents = ReturnType<typeof useSubagents>;
type Previews = Readonly<Record<number, string>>;
type Step = NonNullable<Meta['process']>[number];

export function questionQuote(message: MessageListItem) {
  const part = message.data.parts?.find(
    (part) => part.type === 'text' && readCherryMeta(part)?.quotes?.length,
  );
  return part?.type === 'text' ? readCherryMeta(part) : undefined;
}

export function branchIds(message: MessageListItem) {
  return message.role === 'user'
    ? message.questionBranch?.siblings
    : message.branch?.siblings.map(({ id }) => id);
}

function branchPage(message: MessageListItem) {
  const siblings = branchIds(message);
  if (!siblings || siblings.length < 2) return;
  const index = siblings.indexOf(message.id);
  if (index >= 0) return { index, count: siblings.length };
}

function progressLabel(message: MessageListItem, text: string, t: TFunction) {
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
  if (message.status === 'paused') return t('chat.message.stopped');
  if (message.status !== 'pending' || message.role !== 'assistant' || text) return;
  return t('chat.backgroundReply.thinking');
}

export function managedTranscriptFile(part?: CherryMessagePart) {
  if (part?.type !== 'file') return;
  const id = readCherryMeta(part)?.fileEntryId;
  return id ? FileEntryIdSchema.safeParse(id).data : undefined;
}

type Thumbnails = Readonly<Record<string, string | undefined>>;

function fileLabels(parts: readonly CherryMessagePart[], t: TFunction, thumbnails?: Thumbnails) {
  const files = parts.flatMap((part, index) => {
    if (part.type !== 'file') return [];
    const image = part.mediaType.toLowerCase().startsWith('image/');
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
    pending && getToolDisplayState(part) === 'running'
      ? part.progress?.calls.findLast((call) => call.status === 'running')
      : undefined;
  const titleKey = nested && getBuiltInToolTitleKey(nested.name);
  const label = nested
    ? titleKey
      ? t(titleKey)
      : (nested.title ?? nested.name)
    : (getToolActivityTitle(part, t) ??
      getConversationToolTitle(getBuiltInToolLookupName(part) ?? getToolName(part), t));
  return { index, label, status: t(getToolActivityStatusKey(part, pending)) };
}

/** Only send display summaries. Full tool results and complete phases stay with their owner. */
function assistantBody(
  message: MessageListItem,
  input: readonly CherryMessagePart[],
  t: TFunction,
  subagents?: Subagents,
  previews?: Previews,
) {
  const { parts, bodyTextParts, process: activity } = selectAssistantBodyTextParts(input);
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
  const running = message.status === 'pending';
  const duration =
    !running && steps.length
      ? getProcessDuration(
          message.stats,
          process.map(({ part }) => part),
        )
      : undefined;
  const title = running
    ? t('chat.process.processing')
    : tools
      ? t('chat.process.toolCalls', { count: tools })
      : t('chat.process.title');
  const elapsed =
    duration === undefined
      ? undefined
      : t('chat.process.elapsed', { seconds: Math.max(1, Math.round(duration / 1000)) });
  const hasSources =
    parts.some((part) => part.type === 'source-url') ||
    message.data.citationSources?.some((source) => source.url);
  return {
    text,
    sourceNumbers: citations.sourceNumberById,
    process: steps.length ? steps : undefined,
    processTitle: steps.length ? [title, elapsed].filter(Boolean).join(' · ') : undefined,
    sources: hasSources ? t('chat.sources.title') : undefined,
  };
}

function translationMeta(
  message: MessageListItem,
  translation: MessageTranslationState | undefined,
  sourceNumbers: ReadonlyMap<string, number>,
  t: TFunction,
) {
  if (!translation || translation.status === 'idle') return;
  const title =
    translation.status === 'running'
      ? t('chat.translation.translating')
      : t(translation.visible ? 'chat.translation.hide' : 'chat.translation.show');
  const feedback = translationFeedbackKey(translation);
  const text =
    translation.visible && translation.content
      ? (resolveTranslatedText(message.data, translation.content, sourceNumbers, 'reference')
          ?.markdown ?? translation.content)
      : '';
  return {
    title,
    visible: translation.visible,
    text: stripInternalCitationTokens(text, 'markdown'),
    feedback: feedback && translation.visible ? t(feedback) : undefined,
  };
}

type RowOptions = {
  showDisclaimer?: boolean;
  state?: ChatMessageRowState;
  translation?: MessageTranslationState;
  subagents?: Subagents;
  thumbnails?: Thumbnails;
  previews?: Previews;
};

export function createNshRowProjector(t: TFunction) {
  // The conversation source shares unchanged display objects across stream snapshots.
  const cache = new WeakMap<MessageListItem, RowOptions & { row: NshTranscriptRow }>();
  return (
    message: MessageListItem,
    { showDisclaimer, state, translation, subagents, thumbnails, previews }: RowOptions = {},
  ): NshTranscriptRow => {
    if (message.role === 'system') throw new Error('System events require the standard transcript');
    const cached = cache.get(message);
    if (cached?.row.meta?.inline) return cached.row;
    // A card, even an unfinished one, stays entirely in the React row. Its toolbar,
    // presentation and input state update there without republishing its source to NSH.
    if (
      !cached &&
      message.role === 'assistant' &&
      !message.imageGeneration &&
      message.data.parts &&
      answerBlocks(message.data.parts).length
    ) {
      const row: NshTranscriptRow = {
        id: message.id,
        role: 'assistant',
        pending: message.status === 'pending',
        text: '',
        details: false,
        meta: { inline: true },
      };
      cache.set(message, { row });
      return row;
    }
    const footer = showDisclaimer ? t('chat.input.disclaimer') : undefined;
    const agents =
      subagents?.tasks.length && message.data.parts?.some(isToolMessagePart)
        ? subagents
        : undefined;
    if (
      cached &&
      cached.row.footer === footer &&
      cached.state === state &&
      cached.translation === translation &&
      cached.thumbnails === thumbnails &&
      cached.previews === previews &&
      cached.subagents === agents
    )
      return cached.row;
    const parts = message.data.parts ?? [];
    const assistant =
      message.role === 'assistant' ? assistantBody(message, parts, t, agents, previews) : undefined;
    const text =
      assistant?.text ??
      parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    const status =
      assistant?.processTitle && message.status === 'pending'
        ? undefined
        : progressLabel(message, text, t);
    const fields = message.role === 'user' ? questionQuote(message) : undefined;
    const meta: Meta = {
      model: message.model?.name ?? message.modelName,
      time: state?.showsTimestamp ? formatMessageCreatedAt(message.createdAt) : undefined,
      canRetry: (message.role === 'assistant' && state?.canRetry) || undefined,
      failed: message.status === 'error' || undefined,
      files: fileLabels(parts, t, thumbnails),
      quote: fields?.quotes?.length ? messageQuoteLine(fields, t) : undefined,
      branch: branchPage(message),
      process: assistant?.process,
      processTitle: assistant?.processTitle,
      sources: assistant?.sources,
      translation: assistant && translationMeta(message, translation, assistant.sourceNumbers, t),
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
    cache.set(message, { row, state, translation, subagents: agents, thumbnails, previews });
    return row;
  };
}
