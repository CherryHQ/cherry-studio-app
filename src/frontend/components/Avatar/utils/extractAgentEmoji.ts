import { AgentEmojiAvatarSchema } from '@/shared/data/types/agent';

const EMOJI_CLUSTER_PATTERN =
  /^(?:\p{Regional_Indicator}{2}|[#*0-9]\ufe0f?\u20e3|\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:\u200d(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])(?:\ufe0f|\p{Emoji_Modifier})?)*)$/u;

/** Check the selected grapheme as a whole, including joined emoji, keycaps and flags. */
export function extractAgentEmoji(text: string): string | undefined {
  return EMOJI_CLUSTER_PATTERN.test(text) && AgentEmojiAvatarSchema.safeParse(text).success
    ? text
    : undefined;
}
