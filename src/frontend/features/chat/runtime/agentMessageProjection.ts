import type { MessageListItem } from '@/frontend/components/Message';
import {
  type AgentPartProjection,
  toAgentMessageDisplayParts,
} from '@/frontend/components/Message/agentParts';
import type {
  AgentMessagePart,
  AgentMessageView,
  AgentSubmitMessageInput,
} from '@/shared/contracts/agent';
import type { MessageStatus } from '@/shared/data/types/message';
import { projectAgentMessageDisplay } from '@/shared/utils/agentMessageDisplay';

import { indexMessageNodes } from './messageTreeView';

export { hydrateDeferredToolPart } from '@/frontend/utils/agentToolOutput';

type AgentMessageItemProjection = Readonly<{
  item: MessageListItem;
  source: AgentMessageView;
}>;

export type AgentMessageListProjectionCache = {
  items: readonly MessageListItem[];
  itemsByMessageId: Map<string, AgentMessageItemProjection>;
  partsBySource: WeakMap<AgentMessagePart, AgentPartProjection>;
};

export function createAgentMessageListProjectionCache(): AgentMessageListProjectionCache {
  return {
    items: [],
    itemsByMessageId: new Map(),
    partsBySource: new WeakMap(),
  };
}

function toDisplayStatus(status: AgentMessageView['status']): MessageStatus {
  switch (status) {
    case 'pending':
    case 'streaming':
      return 'pending';
    case 'error':
      return 'error';
    case 'cancelled':
    case 'interrupted':
      return 'paused';
    case 'success':
      return 'success';
  }
}

export function resolveMessageModel(message: AgentMessageView): MessageListItem['model'] {
  if (message.inferenceSnapshot?.status !== 'supported') {
    return undefined;
  }

  const snapshot = message.inferenceSnapshot.snapshot.model;
  const name = snapshot.name.trim();

  if (!name) {
    return undefined;
  }

  return {
    id: snapshot.uniqueModelId,
    modelId: snapshot.modelId,
    name,
    providerId: snapshot.providerId,
  };
}

export function toAgentMessageListItem(
  message: AgentMessageView,
  cache?: AgentMessageListProjectionCache,
): MessageListItem | undefined {
  if (message.role !== 'user' && message.role !== 'assistant') {
    return undefined;
  }

  const cached = cache?.itemsByMessageId.get(message.id);
  if (cached?.source === message) {
    return cached.item;
  }

  const model = resolveMessageModel(message);
  const voiceModelName =
    !model && message.role === 'assistant'
      ? message.parts.find(
          (part): part is Extract<AgentMessagePart, { type: 'text' }> =>
            part.type === 'text' && Boolean(part.voiceTurn?.modelName),
        )?.voiceTurn?.modelName
      : undefined;
  const item = {
    agentSessionId: message.sessionId,
    createdAt: message.createdAt,
    data: {
      ...toAgentMessageDisplayParts(
        message.status === 'cancelled'
          ? projectAgentMessageDisplay(message).parts.filter(
              (part) =>
                part.type !== 'data-error' ||
                (part.data.code !== 'CANCELLED' && part.data.failure?.source.code !== 'aborted'),
            )
          : projectAgentMessageDisplay(message).parts,
        cache,
      ),
      ...(message.translations ? { translations: message.translations } : {}),
    },
    id: message.id,
    ...(message.inferenceSnapshot?.status === 'supported' &&
    message.inferenceSnapshot.snapshot.imageGeneration
      ? { imageGeneration: message.inferenceSnapshot.snapshot.imageGeneration }
      : {}),
    ...(model ? { model } : {}),
    ...(voiceModelName ? { modelName: voiceModelName } : {}),
    // Only answers are switched in the transcript; a question has one answer path to follow.
    ...(message.siblings && message.role === 'assistant'
      ? {
          branch: {
            key: `answers:${message.parentId}`,
            siblings: message.siblings.map((sibling) => ({
              id: sibling.id,
              status: toDisplayStatus(sibling.id === message.id ? message.status : sibling.status),
              modelId: sibling.modelId,
            })),
          },
        }
      : {}),
    // Editing a sent question adds a sibling question; the row offers those versions.
    ...(message.siblings && message.role === 'user'
      ? { questionBranch: { siblings: message.siblings.map((sibling) => sibling.id) } }
      : {}),
    role: message.role,
    ...(message.stats ? { stats: message.stats } : {}),
    status: toDisplayStatus(message.status),
    ...(message.turnId ? { turnId: message.turnId } : {}),
  } satisfies MessageListItem;
  cache?.itemsByMessageId.set(message.id, { item, source: message });
  return item;
}

/** Immediate display of a send, using the same row IDs that persistence will receive. */
export function createPendingChatMessages(
  input: Pick<
    AgentSubmitMessageInput,
    'parts' | 'userMessageId' | 'assistantMessageId' | 'imageGeneration'
  >,
): readonly [MessageListItem, MessageListItem] {
  const createdAt = new Date().toISOString();
  const inputFileEntryIds = input.parts.flatMap((part) =>
    part.type === 'file' ? [part.fileEntryId] : [],
  );
  const parts = input.parts.map(
    (part, index): AgentMessagePart =>
      part.type === 'file'
        ? { ...part, id: `input-${index}`, purpose: 'input-attachment' }
        : { ...part, id: `input-${index}`, state: 'done' },
  );
  return [
    {
      createdAt,
      data: toAgentMessageDisplayParts(parts),
      id: input.userMessageId,
      role: 'user',
      status: 'pending',
    },
    {
      createdAt,
      data: { parts: [] },
      id: input.assistantMessageId,
      ...(input.imageGeneration ? { imageGeneration: input.imageGeneration } : {}),
      ...(inputFileEntryIds.length > 0 ? { inputFileEntryIds } : {}),
      role: 'assistant',
      status: 'pending',
    },
  ];
}

export function mergeAgentMessageViews(
  persisted: readonly AgentMessageView[],
  live: readonly AgentMessageView[],
): readonly AgentMessageView[] {
  if (live.length === 0) {
    return orderMessageParents(persisted);
  }
  if (persisted.length === 0) {
    return orderMessageParents(live);
  }

  const liveById = new Map(live.map((message) => [message.id, message]));
  const persistedById = indexMessageNodes(persisted);
  const compareMessages = (left: AgentMessageView, right: AgentMessageView) =>
    Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
    // Use reservation order only to place detached live rows around a bounded history window.
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  // Arrival order also orders accepted steer questions whose intervening assistant has no output yet.
  const newLive = live.filter((message) => !persistedById.has(message.id));
  const merged: AgentMessageView[] = [];
  let liveIndex = 0;

  // A bounded history window can omit older live rows. Insert them in transcript
  // order instead of moving old questions after the latest saved answers.
  for (const message of persisted) {
    while (liveIndex < newLive.length && compareMessages(newLive[liveIndex], message) < 0) {
      merged.push(newLive[liveIndex++]);
    }
    const active = liveById.get(message.id);
    if (
      active &&
      message.translations &&
      active.translations !== message.translations &&
      (!active.translations || message.updatedAt >= active.updatedAt)
    ) {
      const translated = { ...active, translations: message.translations };
      liveById.set(message.id, translated);
      merged.push(translated);
    } else {
      merged.push(active ?? message);
    }
  }
  merged.push(...newLive.slice(liveIndex));
  return orderMessageParents(merged, (id) => liveById.get(id) ?? persistedById.get(id));
}

function orderMessageParents(
  messages: readonly AgentMessageView[],
  getMessage = (id: string) => indexMessageNodes(messages).get(id),
): readonly AgentMessageView[] {
  const visited = new Set<string>();
  const ordered: AgentMessageView[] = [];
  function visit(message: AgentMessageView) {
    if (visited.has(message.id)) return;
    visited.add(message.id);
    const parent = message.parentId ? getMessage(message.parentId) : undefined;
    if (parent) visit(parent);
    ordered.push(message);
  }
  for (const message of messages) visit(message);
  return ordered.every((message, index) => message === messages[index]) ? messages : ordered;
}

export function toAgentMessageListItems(
  messages: readonly AgentMessageView[],
  cache?: AgentMessageListProjectionCache,
): readonly MessageListItem[] {
  const items = messages.flatMap((message) => {
    const item = toAgentMessageListItem(message, cache);
    return item ? [item] : [];
  });

  if (!cache) {
    return items;
  }

  const activeMessageIds = new Set(messages.map((message) => message.id));
  for (const messageId of cache.itemsByMessageId.keys()) {
    if (!activeMessageIds.has(messageId)) {
      cache.itemsByMessageId.delete(messageId);
    }
  }

  if (
    cache.items.length === items.length &&
    cache.items.every((previousItem, index) => previousItem === items[index])
  ) {
    return cache.items;
  }

  cache.items = items;
  return items;
}
