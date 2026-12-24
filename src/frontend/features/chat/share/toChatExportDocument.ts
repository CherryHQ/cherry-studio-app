import dayjs from 'dayjs';

import type { TranscriptAvatar, TranscriptMessage } from '@/frontend/appShell/conversation';
import { toAgentMessageDisplayParts } from '@/frontend/components/Message/agentParts';
import {
  projectTranscriptParts,
  type AnswerContext,
} from '@/frontend/components/Message/interactive/text';
import { replaceChatCitations } from '@/frontend/utils/chatExportCitations';
import {
  collectCitationSources,
  conversationCitationSources,
  resolveMessageCitations,
} from '@/frontend/utils/messageCitations';
import { omitGeneratedImageReferencesFromMarkdown } from '@/frontend/utils/omitGeneratedImageReferences';
import type { AgentMessageView } from '@/shared/contracts/agent';
import {
  DOCUMENT_EXPORT_MAX_SECTIONS,
  DocumentExportError,
  type ExportAvatar,
  type ExportBlock,
  type ExportDocument,
} from '@/shared/contracts/documentExport';
import { DEFAULT_EMPTY_AGENT_AVATAR } from '@/shared/data/types/agent';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import type { AppLanguage } from '@/shared/utils/languages';
import { messageTranslationText } from '@/shared/utils/messageTranslation';
import { sha256HexOfText } from '@/shared/utils/sha256';

import type { ChatShareTranslations } from './chatShareTarget';

export type ChatExportOptions = {
  interactive?: AnswerContext;
  title: string;
  assistantAvatar?: TranscriptAvatar;
  translations?: ChatShareTranslations;
  labels: {
    user: string;
    assistant: string;
    sources(count: number): string;
    file: string;
    status: string;
    scheduledTask?(taskName?: string): string;
    translation(language: AppLanguage): string;
    messageStatuses: Record<AgentMessageView['status'], string>;
  };
};

export type ChatExportMessage = TranscriptMessage & { truncated?: boolean };

export function isChatMessageExportable(message: ChatExportMessage) {
  return (
    !message.truncated &&
    message.role !== 'system' &&
    message.status !== 'pending' &&
    message.status !== 'streaming'
  );
}

export function toChatExportDocument(
  messages: readonly ChatExportMessage[],
  options: ChatExportOptions,
): ExportDocument {
  if (messages.length > DOCUMENT_EXPORT_MAX_SECTIONS) throw new DocumentExportError('size-limit');
  if (!messages.length || messages.some((message) => !isChatMessageExportable(message)))
    throw new Error('Invalid export selection');
  const assets: Record<string, NonNullable<ExportDocument['assets']>[string]> = {};
  const assistantAvatar = resolveExportAvatar(options.assistantAvatar, assets);
  const messageParts = messages.map((message) => {
    const imageIds = new Set(
      message.parts.flatMap((part) =>
        part.type === 'file' && part.mediaType.toLowerCase().startsWith('image/')
          ? [part.fileEntryId]
          : [],
      ),
    );
    const parts =
      options.interactive && message.role === 'assistant'
        ? projectTranscriptParts(message.parts, message.id, {
            ...options.interactive,
            cardRevision: message.cardRevision,
          })
        : message.parts;
    return parts.map((part) => {
      if (message.role === 'user' || part.type !== 'text') return part;
      const text = omitGeneratedImageReferencesFromMarkdown(part.text, imageIds);
      return text === part.text ? part : { ...part, text };
    });
  });
  const presentations = messageParts.map((parts) =>
    toAgentMessageDisplayParts(
      parts.filter((part) => part.type !== 'tool-summary' && part.type !== 'prepared-file'),
    ),
  );
  const registry = conversationCitationSources(
    messages.map((message, index) => ({
      id: message.id,
      parts: presentations[index].parts ?? [],
      sources: message.citationSources ?? [],
    })),
  );
  const sections = messages.map((message, messageIndex) => {
    const presentation = presentations[messageIndex];
    const citations = resolveMessageCitations(
      presentation.parts ?? [],
      registry.get(message.id),
      'export',
    );
    const allSources = collectCitationSources(presentation.parts ?? [], registry.get(message.id));
    const sources = new Map(
      [...allSources].filter(
        (entry): entry is [string, { id: string; title: string; url: string }] =>
          Boolean(entry[1].url),
      ),
    );
    const orderedSources = [...sources].sort(
      ([left], [right]) =>
        (citations.sourceNumberById.get(left) ?? Infinity) -
        (citations.sourceNumberById.get(right) ?? Infinity),
    );
    const blocks: ExportBlock[] = [];
    const attachments: ExportBlock[] = [];
    const parts = messageParts[messageIndex];
    const resultIndex = finalTextIndex(parts);
    parts.forEach((part, index) => {
      if (part.type === 'file' || part.type === 'prepared-file') {
        const name = part.filename || options.labels.file;
        if (part.mediaType.toLowerCase().startsWith('image/')) {
          const assetId = `${message.id}:${part.id}`;
          if (part.type === 'file')
            assets[assetId] = {
              kind: 'managed-file',
              fileEntryId: FileEntryIdSchema.parse(part.fileEntryId),
            };
          else if (part.base64 !== undefined)
            assets[assetId] = { kind: 'prepared-image', base64: part.base64 };
          // Generated pictures belong beside the answer in transcript order.
          blocks.push({ kind: 'image', assetId, alt: name });
        } else attachments.push({ kind: 'attachment', name, mediaType: part.mediaType });
      } else if (part.type === 'data-scheduled-run-report') {
        const label =
          options.labels.scheduledTask?.(part.data.taskName) ??
          part.data.taskName ??
          part.data.taskId;
        if (label) blocks.push({ kind: 'text', text: label });
      } else if (part.type === 'text' && part.text.trim()) {
        const block: ExportBlock =
          message.role === 'user'
            ? { kind: 'text', text: part.text }
            : {
                kind: 'markdown',
                source:
                  citations.textByPartIndex.get(presentation.partKeys?.indexOf(part.id) ?? -1)
                    ?.markdown ?? part.text,
              };
        if (message.role === 'user' || index === resultIndex) blocks.push(block);
      }
    });
    blocks.push(...attachments);
    const seenUrls = new Set<string>();
    const exportNumberById = new Map(citations.sourceNumberById);
    const numberByUrl = new Map<string, number>();
    for (const [id, source] of sources) {
      const assigned = citations.sourceNumberById.get(id);
      if (assigned !== undefined) numberByUrl.set(source.url, assigned);
    }
    let nextSourceNumber = Math.max(0, ...citations.sourceNumberById.values()) + 1;
    const links = orderedSources.flatMap(([, source]) => {
      if (seenUrls.has(source.url)) return [];
      seenUrls.add(source.url);
      const number = numberByUrl.get(source.url) ?? nextSourceNumber++;
      numberByUrl.set(source.url, number);
      return [
        {
          label: `${number}. ${source.title}`,
          url: source.url,
        },
      ];
    });
    for (const [id, source] of sources) {
      const number = numberByUrl.get(source.url);
      if (number !== undefined && !exportNumberById.has(id)) exportNumberById.set(id, number);
    }
    if (links.length)
      blocks.push({
        kind: 'links',
        summary: options.labels.sources(links.length),
        items: links,
      });
    for (const attachment of message.attachments ?? [])
      blocks.push({ kind: 'attachment', ...attachment });
    const translation = options.translations?.[message.id];
    const source =
      translation &&
      message.role === 'assistant' &&
      message.status === 'success' &&
      messageTranslationText(
        message.parts.filter(
          (part) => part.type !== 'tool-summary' && part.type !== 'prepared-file',
        ),
      );
    if (
      translation &&
      source &&
      sha256HexOfText(source) === translation.sourceHash &&
      (translation.revision === undefined || translation.revision === message.revision)
    )
      blocks.push({
        kind: 'markdown',
        source: `---\n\n### ${options.labels.translation(translation.language)}\n\n${replaceChatCitations(translation.content, allSources, exportNumberById, presentation.parts)}`,
      });
    const metadata: { label: string; value: string }[] = [];
    if (message.status !== 'success')
      metadata.push({
        label: options.labels.status,
        value: options.labels.messageStatuses[message.status],
      });
    return {
      id: message.id,
      heading: message.role === 'user' ? options.labels.user : options.labels.assistant,
      presentation: message.role === 'user' ? ('bubble' as const) : ('message' as const),
      ...(message.role === 'assistant' && {
        avatar: assistantAvatar,
        ...(message.modelName && { model: message.modelName }),
      }),
      metadata,
      blocks,
    };
  });
  const createdAt = messages.find((message) => message.createdAt)?.createdAt;
  return {
    title: options.title,
    header: {
      title: truncateUtf16(options.labels.assistant, MAX_EXPORT_HEADER_TITLE_LENGTH),
      avatar: assistantAvatar,
      ...(createdAt && dayjs(createdAt).isValid()
        ? { date: dayjs(createdAt).format('YYYY/MM/DD') }
        : {}),
    },
    sections,
    assets,
  };
}

const MAX_EXPORT_HEADER_TITLE_LENGTH = 256;

function truncateUtf16(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const end =
    maxLength > 0 &&
    value.charCodeAt(maxLength - 1) >= 0xd800 &&
    value.charCodeAt(maxLength - 1) <= 0xdbff
      ? maxLength - 1
      : maxLength;
  return value.slice(0, end);
}

function resolveExportAvatar(
  avatar: TranscriptAvatar | undefined,
  assets: Record<string, NonNullable<ExportDocument['assets']>[string]>,
): ExportAvatar {
  if (!avatar) {
    return {
      kind: 'cherry-ip',
      outfit: DEFAULT_EMPTY_AGENT_AVATAR.outfit,
      color: DEFAULT_EMPTY_AGENT_AVATAR.color,
    };
  }
  switch (avatar.kind) {
    case 'emoji':
      return avatar.value;
    case 'cherry-ip':
      return { kind: 'cherry-ip', outfit: avatar.outfit, color: avatar.color };
    case 'image':
      assets['assistant-avatar'] = { kind: 'prepared-image', base64: avatar.base64 };
      return { kind: 'image', assetId: 'assistant-avatar' };
  }
}

/** Match the article's final-answer boundary using persisted Agent parts, without UI projections. */
function finalTextIndex(parts: Readonly<TranscriptMessage['parts']>): number | undefined {
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index];
    if (
      part.type === 'file' ||
      part.type === 'prepared-file' ||
      part.type === 'data-error' ||
      part.type === 'source-url' ||
      part.type === 'data-search-suggestions' ||
      part.type === 'data-compaction-anchor' ||
      part.type === 'data-scheduled-run-report' ||
      ((part.type === 'text' || part.type === 'reasoning') && !part.text.trim())
    )
      continue;
    return part.type === 'text' ? index : undefined;
  }
  return undefined;
}

export { replaceChatCitations };
