import { parseCherryIpAvatarSpec } from '@cherrystudio/cherry-avatar';
import { fromByteArray, toByteArray } from 'base64-js';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { TranscriptAvatar } from '@/frontend/appShell/conversation';
import {
  AgentEmojiAvatarSchema,
  DEEPSEEK_AGENT_AVATAR,
  DEFAULT_EMPTY_AGENT_AVATAR,
} from '@/shared/data/types/agent';
import { assertValidExportImage, MAX_EXPORT_IMAGE_BYTES } from '@/shared/utils/inspectExportImage';

const DEEPSEEK_AVATAR_IMAGE = require('@/assets/avatars/deepseek.webp');
const MAX_DIRECT_AVATAR_BYTES = 64 * 1024;
const EXPORT_AVATAR_DIMENSION = 128;
const EXPORT_AVATAR_WEBP_QUALITY = 0.82;
const MAX_REMOTE_TEXT_AVATAR_LENGTH = 64;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const DATA_IMAGE_BASE64_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i;

let cachedDeepseekBase64: string | undefined;

export type ExportAgentAvatarInput = {
  avatar?: null | string;
  avatarUri?: null | string;
  emoji?: string;
};

/**
 * Snapshot the Agent's current avatar into self-contained export data, matching
 * `AgentAvatar` precedence: resolved image, bundled DeepSeek artwork, Cherry IP
 * preset, configured emoji, or the empty-avatar red mochi fallback.
 */
export async function prepareExportAgentAvatar(
  input: ExportAgentAvatarInput,
  signal: AbortSignal,
): Promise<TranscriptAvatar> {
  signal.throwIfAborted();
  if (input.avatarUri) {
    const base64 = await readAvatarImageBase64(input.avatarUri, signal);
    if (base64) return { kind: 'image', base64 };
  }
  if (input.avatar === DEEPSEEK_AGENT_AVATAR) {
    const base64 = await readDeepseekAvatarBase64(signal);
    if (base64) return { kind: 'image', base64 };
  }
  const trimmedEmoji = input.emoji?.trim();
  const cherrySpec =
    parseCherryIpAvatarSpec(trimmedEmoji) ?? parseCherryIpAvatarSpec(input.avatar ?? undefined);
  if (cherrySpec) {
    return { kind: 'cherry-ip', outfit: cherrySpec.outfit, color: cherrySpec.color };
  }
  const avatarEmoji =
    (trimmedEmoji && trimmedEmoji.length <= MAX_REMOTE_TEXT_AVATAR_LENGTH
      ? trimmedEmoji
      : undefined) ??
    (input.avatar && AgentEmojiAvatarSchema.safeParse(input.avatar).success
      ? input.avatar
      : undefined);
  if (avatarEmoji) {
    return { kind: 'emoji', value: avatarEmoji };
  }
  return {
    kind: 'cherry-ip',
    outfit: DEFAULT_EMPTY_AGENT_AVATAR.outfit,
    color: DEFAULT_EMPTY_AGENT_AVATAR.color,
  };
}

function validBase64(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length % 4 === 0 && BASE64_PATTERN.test(trimmed)
    ? trimmed
    : undefined;
}

async function readAvatarImageBase64(
  uri: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const inlineMatch = DATA_IMAGE_BASE64_PATTERN.exec(uri);
  if (inlineMatch) {
    const base64 = validBase64(inlineMatch[1]);
    if (!base64) return undefined;
    try {
      assertValidExportImage(toByteArray(base64));
      return base64;
    } catch {
      return undefined;
    }
  }
  try {
    const file = new File(uri);
    if (!file.exists || file.size <= 0 || file.size > MAX_EXPORT_IMAGE_BYTES) return undefined;
    const bytes = await file.bytes();
    signal.throwIfAborted();
    // Validate still-image container headers and bounds before any native decoder touches the file.
    assertValidExportImage(bytes);
    if (bytes.byteLength > MAX_DIRECT_AVATAR_BYTES) {
      const resized = await downsampleAvatarImage(uri, signal).catch(() => {
        signal.throwIfAborted();
        return undefined;
      });
      if (resized) return resized;
    }
    return fromByteArray(bytes);
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
}

async function downsampleAvatarImage(
  uri: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const context = ImageManipulator.manipulate(uri, {
    maxHeight: EXPORT_AVATAR_DIMENSION,
    maxWidth: EXPORT_AVATAR_DIMENSION,
  });
  let image: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
  let outputUri: string | undefined;
  try {
    image = await context.renderAsync();
    signal.throwIfAborted();
    const saved = await image.saveAsync({
      compress: EXPORT_AVATAR_WEBP_QUALITY,
      format: SaveFormat.WEBP,
    });
    outputUri = saved.uri;
    signal.throwIfAborted();
    const outputFile = new File(outputUri);
    if (!outputFile.exists || outputFile.size <= 0 || outputFile.size > MAX_EXPORT_IMAGE_BYTES)
      return undefined;
    const outputBytes = await outputFile.bytes();
    signal.throwIfAborted();
    assertValidExportImage(outputBytes);
    return fromByteArray(outputBytes);
  } finally {
    image?.release();
    context.release();
    if (outputUri) {
      try {
        const temp = new File(outputUri);
        if (temp.exists) temp.delete();
      } catch {
        /* Best-effort temporary cleanup. */
      }
    }
  }
}

async function readDeepseekAvatarBase64(signal: AbortSignal): Promise<string | undefined> {
  if (cachedDeepseekBase64) return cachedDeepseekBase64;
  try {
    const [asset] = await Asset.loadAsync([DEEPSEEK_AVATAR_IMAGE]);
    signal.throwIfAborted();
    if (!asset?.localUri) return undefined;
    const bytes = await new File(asset.localUri).bytes();
    signal.throwIfAborted();
    assertValidExportImage(bytes);
    const base64 = fromByteArray(bytes);
    cachedDeepseekBase64 = base64;
    return base64;
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
}
