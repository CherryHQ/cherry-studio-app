import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

const EMOJI_CLUSTER_PATTERN =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\ufe0f?\u20e3|\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:\u200d(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])(?:\ufe0f|\p{Emoji_Modifier})?)*)/gu;

/**
 * Extracts a single valid emoji from native keyboard text input.
 *
 * Uses a Unicode regex instead of `Intl.Segmenter` so it behaves consistently on
 * Hermes. When an existing emoji is present, ignores plain text typed around it
 * (for example IME pinyin composition) while replacing it when a new emoji is
 * appended or prepended.
 */
export function extractAgentEmoji(text: string, currentEmoji?: string): string | undefined {
  const candidates = text.match(EMOJI_CLUSTER_PATTERN);
  if (!candidates) return undefined;

  const valid = candidates.filter(
    (candidate) => AgentEmojiAvatarSchema.safeParse(candidate).success,
  );
  if (valid.length === 0) return undefined;

  if (valid.length === 1) {
    const only = valid[0];
    if (currentEmoji && only === currentEmoji && text !== currentEmoji) {
      return undefined;
    }
    return only;
  }

  if (currentEmoji) {
    for (let index = valid.length - 1; index >= 0; index -= 1) {
      const candidate = valid[index];
      if (candidate !== currentEmoji) return candidate;
    }
  }

  return valid.at(-1);
}
