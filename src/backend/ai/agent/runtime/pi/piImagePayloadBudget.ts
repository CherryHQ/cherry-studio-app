import type { ImageContent, Message } from '@earendil-works/pi-ai';
import { toByteArray } from 'base64-js';

import type { RuntimeImageProcessor } from '../durableTypes';

const DEFAULT_MAX_IMAGE_DIMENSION = 2000;
const MAX_PAYLOAD_SAFETY_MARGIN_BYTES = 384 * 1024;
const PAYLOAD_SAFETY_MARGIN_RATIO = 0.15;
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

/** Measure only the non-image parts of messages using the exact same image scope as `collectImageSlots`. */
function serializedBytesWithoutImageData(messages: readonly Message[]): number {
  const stripped = messages.map((message) => {
    if (
      (message.role !== 'user' && message.role !== 'toolResult') ||
      !Array.isArray(message.content)
    ) {
      return message;
    }
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === 'image' ? { ...part, data: '' } : part,
      ),
    };
  });
  return new TextEncoder().encode(JSON.stringify(stripped)).byteLength;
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

export function hasPiRequestImages(messages: readonly Message[]): boolean {
  return collectImageSlots(messages).length > 0;
}

function inferCompactableHistory(
  messages: readonly Message[],
  slots: readonly ImageSlot[],
  maxPayloadBytes: number,
): boolean {
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex <= 0) return false;
  // System messages are never compactable by Pi's `selectPayloadCut`.
  const priorNonSystem = messages
    .slice(0, lastUserIndex)
    .filter((message) => message.role !== 'system');
  if (priorNonSystem.length === 0) return false;
  const priorImageBytes = slots
    .filter(
      (slot) => slot.messageIndex < lastUserIndex && messages[slot.messageIndex]?.role !== 'system',
    )
    .reduce((sum, slot) => sum + slot.image.data.length, 0);
  if (priorImageBytes > 0) return true;
  const priorNonImageBytes = serializedBytesWithoutImageData(priorNonSystem);
  return priorNonImageBytes > Math.floor(maxPayloadBytes * PRIOR_TEXT_DEFERRAL_RATIO);
}

/**
 * Downscale inline images on the outgoing wire view when a multi-image (or mixed PDF + image)
 * request would otherwise exceed the serialized payload ceiling, without mutating stored managed
 * files or history. Reallocates remaining budget across compressible images when any image cannot
 * be re-encoded (such as an animated GIF), and defers to Pi's overflow compaction only when genuine
 * compactable history precedes the active run and fitting everything would crush image quality
 * below the multi-turn floor.
 */
export async function fitPiRequestImagesToPayloadBudget(
  messages: readonly Message[],
  {
    maxPayloadBytes,
    extraNonImageBytes = 0,
    hasCompactableHistory,
    lastRejectedBytes,
    processor,
    signal,
  }: {
    maxPayloadBytes: number;
    extraNonImageBytes?: number;
    hasCompactableHistory?: boolean;
    lastRejectedBytes?: number;
    processor: RuntimeImageProcessor | undefined;
    signal?: AbortSignal;
  },
): Promise<Message[] | undefined> {
  if (!processor || !Number.isFinite(maxPayloadBytes) || maxPayloadBytes <= 0) return undefined;

  const slots = collectImageSlots(messages);
  if (slots.length === 0) return undefined;

  const safetyMarginBytes = Math.min(
    MAX_PAYLOAD_SAFETY_MARGIN_BYTES,
    Math.floor(maxPayloadBytes * PAYLOAD_SAFETY_MARGIN_RATIO),
  );
  const nonImageBytes = serializedBytesWithoutImageData(messages) + Math.max(0, extraNonImageBytes);
  const targetImageBytes =
    maxPayloadBytes -
    safetyMarginBytes -
    nonImageBytes -
    slots.length * PER_IMAGE_WIRE_OVERHEAD_BYTES;
  const totalImageBytes = slots.reduce((sum, slot) => sum + slot.image.data.length, 0);
  if (totalImageBytes <= targetImageBytes) return undefined;

  const singleTurnFloor = Math.min(
    SINGLE_TURN_MIN_IMAGE_BASE64_BYTES,
    Math.max(4, Math.floor(maxPayloadBytes / 64)),
  );
  const multiTurnFloor = Math.min(
    MULTI_TURN_MIN_IMAGE_BASE64_BYTES,
    Math.max(singleTurnFloor, Math.floor(maxPayloadBytes / 16)),
  );
  const deferToCompaction =
    hasCompactableHistory ?? inferCompactableHistory(messages, slots, maxPayloadBytes);
  const allowFloorFallback = lastRejectedBytes !== undefined || !deferToCompaction;

  if (targetImageBytes <= 0 && !allowFloorFallback) return undefined;
  const effectiveTargetImageBytes =
    targetImageBytes > 0 ? targetImageBytes : slots.length * singleTurnFloor;

  const fixed = new Set<number>();
  const current = slots.map((slot) => slot.image);
  const updates = new Map<number, Map<number, ImageContent>>();

  for (let round = 0; round <= slots.length; round++) {
    const totalCurrentBytes = current.reduce((sum, image) => sum + image.data.length, 0);
    if (totalCurrentBytes <= effectiveTargetImageBytes) break;

    let fixedBytes = 0;
    const adjustableIndices: number[] = [];
    for (let i = 0; i < slots.length; i++) {
      if (fixed.has(i)) fixedBytes += current[i]!.data.length;
      else adjustableIndices.push(i);
    }
    if (adjustableIndices.length === 0) break;
    const remainingBudget = effectiveTargetImageBytes - fixedBytes;

    let subBudgets: number[];
    let floorPass = false;
    if (remainingBudget <= 0) {
      if (!allowFloorFallback) break;
      subBudgets = adjustableIndices.map(() => singleTurnFloor);
      floorPass = true;
    } else {
      subBudgets = allocateImagePayloadBudgets(
        adjustableIndices.map((index) => current[index]!.data.length),
        remainingBudget,
      );
      const shrunkBudgets = subBudgets.filter(
        (budget, pos) => budget < current[adjustableIndices[pos]!]!.data.length,
      );
      if (shrunkBudgets.length === 0) break;
      const minShrunkBudget = Math.min(...shrunkBudgets);
      if (
        deferToCompaction &&
        lastRejectedBytes === undefined &&
        minShrunkBudget < multiTurnFloor
      ) {
        if (updates.size === 0) return undefined;
        break;
      }
      if (minShrunkBudget < singleTurnFloor) {
        if (!allowFloorFallback) break;
        subBudgets = subBudgets.map((budget) => Math.max(singleTurnFloor, budget));
        floorPass = true;
      }
    }
    if (
      subBudgets.every((budget, pos) => current[adjustableIndices[pos]!]!.data.length <= budget)
    ) {
      break;
    }

    let addedFixed = false;
    for (let pos = 0; pos < adjustableIndices.length; pos++) {
      signal?.throwIfAborted();
      const slotIndex = adjustableIndices[pos]!;
      const slot = slots[slotIndex]!;
      const maxBytes = subBudgets[pos]!;
      if (current[slotIndex]!.data.length <= maxBytes) continue;

      let bytes: Uint8Array;
      try {
        // Always decode from the original image so reallocation never double-compresses.
        bytes = toByteArray(slot.image.data);
      } catch {
        fixed.add(slotIndex);
        addedFixed = true;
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
        fixed.add(slotIndex);
        addedFixed = true;
        continue;
      }
      signal?.throwIfAborted();
      if (!prepared || prepared.data.length >= current[slotIndex]!.data.length) {
        fixed.add(slotIndex);
        addedFixed = true;
        continue;
      }

      const nextImage: ImageContent = {
        ...slot.image,
        data: prepared.data,
        mimeType: prepared.mimeType,
      };
      current[slotIndex] = nextImage;
      let messageUpdates = updates.get(slot.messageIndex);
      if (!messageUpdates) {
        messageUpdates = new Map();
        updates.set(slot.messageIndex, messageUpdates);
      }
      messageUpdates.set(slot.partIndex, nextImage);
      if (prepared.data.length > maxBytes) {
        fixed.add(slotIndex);
        addedFixed = true;
      }
    }

    if (floorPass || !addedFixed) break;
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
