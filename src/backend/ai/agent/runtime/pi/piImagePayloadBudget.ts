import type { ImageContent, Message } from '@earendil-works/pi-ai';
import { toByteArray } from 'base64-js';

import type { RuntimeImageProcessor } from '../durableTypes';

const DEFAULT_MAX_IMAGE_DIMENSION = 2000;
const MAX_PAYLOAD_SAFETY_MARGIN_BYTES = 512 * 1024;
const PAYLOAD_SAFETY_MARGIN_RATIO = 0.2;
const PER_IMAGE_WIRE_OVERHEAD_BYTES = 256;
const MULTI_TURN_MIN_IMAGE_BASE64_BYTES = 256 * 1024;
const SINGLE_TURN_MIN_IMAGE_BASE64_BYTES = 32 * 1024;
const PRIOR_TEXT_DEFERRAL_RATIO = 0.1;

type ImageSlot = {
  messageIndex: number;
  partIndex: number;
  image: ImageContent;
};

/**
 * Water-fill budget allocation: images already below the fair share keep their full size,
 * and the remaining byte budget is split evenly across larger images.
 */
export function allocateImagePayloadBudgets(
  sizes: readonly number[],
  totalBudget: number,
): number[] {
  const budgets = new Array<number>(sizes.length).fill(0);
  if (sizes.length === 0 || totalBudget <= 0) return budgets;
  const remaining = sizes.map((size, index) => ({ size, index })).sort((a, b) => a.size - b.size);
  let budgetLeft = Math.floor(totalBudget);
  for (let i = 0; i < remaining.length; i++) {
    const count = remaining.length - i;
    const share = Math.floor(budgetLeft / count);
    const item = remaining[i]!;
    if (item.size <= share) {
      budgets[item.index] = item.size;
      budgetLeft -= item.size;
    } else {
      const extra = budgetLeft - share * count;
      for (let j = i; j < remaining.length; j++) {
        budgets[remaining[j]!.index] = share + (j - i < extra ? 1 : 0);
      }
      break;
    }
  }
  return budgets;
}

function serializedBytesWithoutImageData(messages: readonly Message[]): number {
  const stripped = JSON.stringify(messages, (_key, value: unknown) => {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (value as { type?: unknown }).type === 'image' &&
      typeof (value as { data?: unknown }).data === 'string'
    ) {
      return { ...(value as Record<string, unknown>), data: '' };
    }
    return value;
  });
  return new TextEncoder().encode(stripped).byteLength;
}

function collectImageSlots(messages: readonly Message[]): ImageSlot[] {
  const slots: ImageSlot[] = [];
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
    const message = messages[messageIndex]!;
    if (
      (message.role !== 'user' && message.role !== 'toolResult') ||
      !Array.isArray(message.content)
    ) {
      continue;
    }
    for (let partIndex = 0; partIndex < message.content.length; partIndex++) {
      const part = message.content[partIndex];
      if (part?.type === 'image') slots.push({ messageIndex, partIndex, image: part });
    }
  }
  return slots;
}

/**
 * Downscale inline images on the outgoing wire view when a multi-image request would otherwise
 * exceed the local serialized payload ceiling, without mutating stored managed files or history.
 * Defers to Pi's overflow compaction when older turns dominate and fitting everything would crush
 * image quality below the multi-turn floor.
 */
export async function fitPiRequestImagesToPayloadBudget(
  messages: readonly Message[],
  {
    maxPayloadBytes,
    processor,
    signal,
  }: {
    maxPayloadBytes: number;
    processor: RuntimeImageProcessor | undefined;
    signal?: AbortSignal;
  },
): Promise<readonly Message[] | undefined> {
  if (!processor || !Number.isFinite(maxPayloadBytes) || maxPayloadBytes <= 0) return undefined;

  const slots = collectImageSlots(messages);
  if (slots.length === 0) return undefined;

  const safetyMarginBytes = Math.min(
    MAX_PAYLOAD_SAFETY_MARGIN_BYTES,
    Math.floor(maxPayloadBytes * PAYLOAD_SAFETY_MARGIN_RATIO),
  );
  const nonImageBytes = serializedBytesWithoutImageData(messages);
  const targetImageBytes =
    maxPayloadBytes -
    safetyMarginBytes -
    nonImageBytes -
    slots.length * PER_IMAGE_WIRE_OVERHEAD_BYTES;
  const totalImageBytes = slots.reduce((sum, slot) => sum + slot.image.data.length, 0);
  if (totalImageBytes <= targetImageBytes) return undefined;
  if (targetImageBytes <= 0) return undefined;

  const budgets = allocateImagePayloadBudgets(
    slots.map((slot) => slot.image.data.length),
    targetImageBytes,
  );
  const shrunkBudgets = budgets.filter((budget, index) => budget < slots[index]!.image.data.length);
  if (shrunkBudgets.length === 0) return undefined;
  const minShrunkBudget = Math.min(...shrunkBudgets);

  const singleTurnFloor = Math.min(
    SINGLE_TURN_MIN_IMAGE_BASE64_BYTES,
    Math.max(4, Math.floor(maxPayloadBytes / 64)),
  );
  const multiTurnFloor = Math.min(
    MULTI_TURN_MIN_IMAGE_BASE64_BYTES,
    Math.max(singleTurnFloor, Math.floor(maxPayloadBytes / 16)),
  );

  // Determine whether older turns before the current user turn hold enough bytes that compacting
  // them first would meaningfully increase the budget available to the current turn's images.
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex > 0 && minShrunkBudget < multiTurnFloor) {
    const priorMessages = messages.slice(0, lastUserIndex);
    const priorImageBytes = slots
      .filter((slot) => slot.messageIndex < lastUserIndex)
      .reduce((sum, slot) => sum + slot.image.data.length, 0);
    const priorNonImageBytes = serializedBytesWithoutImageData(priorMessages);
    if (
      priorImageBytes > 0 ||
      priorNonImageBytes > Math.floor(maxPayloadBytes * PRIOR_TEXT_DEFERRAL_RATIO)
    ) {
      return undefined;
    }
  }
  if (minShrunkBudget < singleTurnFloor) return undefined;

  const updates = new Map<number, Map<number, ImageContent>>();
  for (let i = 0; i < slots.length; i++) {
    signal?.throwIfAborted();
    const slot = slots[i]!;
    const maxBytes = budgets[i]!;
    if (slot.image.data.length <= maxBytes) continue;
    let bytes: Uint8Array;
    try {
      bytes = toByteArray(slot.image.data);
    } catch {
      continue;
    }
    let prepared: Awaited<ReturnType<RuntimeImageProcessor['prepare']>>;
    try {
      prepared = await processor.prepare(bytes, slot.image.mimeType, {
        maxWidth: DEFAULT_MAX_IMAGE_DIMENSION,
        maxHeight: DEFAULT_MAX_IMAGE_DIMENSION,
        maxBytes,
      });
    } catch {
      signal?.throwIfAborted();
      continue;
    }
    signal?.throwIfAborted();
    if (!prepared || prepared.data.length >= slot.image.data.length) continue;
    let messageUpdates = updates.get(slot.messageIndex);
    if (!messageUpdates) {
      messageUpdates = new Map();
      updates.set(slot.messageIndex, messageUpdates);
    }
    messageUpdates.set(slot.partIndex, {
      ...slot.image,
      data: prepared.data,
      mimeType: prepared.mimeType,
    });
  }

  if (updates.size === 0) return undefined;
  return messages.map((message, messageIndex) => {
    const messageUpdates = updates.get(messageIndex);
    if (!messageUpdates || !Array.isArray(message.content)) return message;
    return {
      ...message,
      content: message.content.map((part, partIndex) => messageUpdates.get(partIndex) ?? part),
    } as Message;
  });
}
