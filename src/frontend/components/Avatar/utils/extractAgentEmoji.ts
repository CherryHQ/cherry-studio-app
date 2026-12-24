import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

const EMOJI_CLUSTER_PATTERN =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\ufe0f?\u20e3|\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:\u200d(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])(?:\ufe0f|\p{Emoji_Modifier})?)*)/gu;

/**
 * Extracts a single valid emoji from native keyboard text input.
 *
 * Uses a Unicode regex instead of `Intl.Segmenter` so it behaves consistently on
 * Hermes. The entire input must consist strictly of valid emoji clusters; plain
 * text, whitespace, mixed strings, and kaomoji (including kaomoji containing
 * pictographic symbols such as `♥` or `✨`) are rejected.
 */
export function extractAgentEmoji(text: string, currentEmoji?: string): string | undefined {
  const candidates = text.match(EMOJI_CLUSTER_PATTERN);
  if (!candidates || candidates.join('') !== text) return undefined;

  if (!candidates.every((candidate) => AgentEmojiAvatarSchema.safeParse(candidate).success)) {
    return undefined;
  }

  if (currentEmoji) {
    for (let index = candidates.length - 1; index >= 0; index -= 1) {
      const candidate = candidates[index];
      if (candidate !== currentEmoji) return candidate;
    }
  }

  return candidates.at(-1);
}
