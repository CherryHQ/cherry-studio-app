import BotIcon from '@cherrystudio/app-icons/icons/bot';
import { Avatar } from '@cherrystudio/ui/components';

import { AgentEmojiAvatarSchema, DEEPSEEK_AGENT_AVATAR } from '@/shared/data/types/agent';

const DEEPSEEK_AVATAR_IMAGE = require('@/assets/avatars/deepseek.webp');
const AGENT_AVATAR_SIZE = 40;
const EMOJI_FONT_SCALE = 0.58;
const INITIAL_FONT_SCALE = 0.42;
const BOT_ICON_SCALE = 0.52;

type AgentAvatarProps = {
  /** Defaults to `name`; pass one explicitly when the name may be blank. */
  accessibilityLabel?: string;
  /** Stored avatar value; emoji and bundled avatars render without a managed image URI. */
  avatar?: null | string;
  /** Desktop text/emoji avatar, distinct from a local managed file reference. */
  emoji?: string;
  /** Controls the fallback when no image or emoji is available (`'bot'` avoids text initials). */
  fallback?: 'initial' | 'bot';
  name: string;
  size?: number;
  testID?: string;
  /** Resolved image URI — an Agent's `avatarUri`, or a draft the user just picked. */
  uri?: null | string;
};

/**
 * Round Agent avatar: resolved image, bundled image, configured emoji, then either
 * the name's initial or a neutral bot glyph on the fallback fill.
 */
export function AgentAvatar({
  accessibilityLabel,
  avatar,
  emoji,
  fallback = 'initial',
  name,
  size = AGENT_AVATAR_SIZE,
  testID,
  uri,
}: AgentAvatarProps) {
  const builtInImage = avatar === DEEPSEEK_AGENT_AVATAR ? DEEPSEEK_AVATAR_IMAGE : undefined;
  const source = uri ? { uri } : builtInImage;
  const avatarEmoji =
    emoji?.trim() ||
    (avatar && AgentEmojiAvatarSchema.safeParse(avatar).success ? avatar : undefined);
  const botIconSize = Math.max(12, Math.round(size * BOT_ICON_SCALE));

  return (
    <Avatar accessibilityLabel={accessibilityLabel ?? name} size={size} testID={testID}>
      {source ? (
        <Avatar.Image
          accessibilityIgnoresInvertColors
          cachePolicy={uri?.startsWith('data:') ? 'memory' : 'memory-disk'}
          contentFit="cover"
          recyclingKey={uri || avatar}
          source={source}
        />
      ) : !avatarEmoji && fallback === 'bot' ? (
        <Avatar.Fallback>
          <BotIcon
            className="text-muted-foreground"
            size={botIconSize}
            strokeWidth={size >= 64 ? 1.5 : 1.8}
          />
        </Avatar.Fallback>
      ) : (
        <Avatar.Fallback
          textProps={{
            style: {
              fontSize: Math.round(size * (avatarEmoji ? EMOJI_FONT_SCALE : INITIAL_FONT_SCALE)),
            },
          }}
        >
          {avatarEmoji ?? getInitial(name)}
        </Avatar.Fallback>
      )}
    </Avatar>
  );
}

/** First grapheme-safe character of the name, uppercased where the script has case. */
function getInitial(name: string) {
  for (const character of name.trim()) {
    return character.toLocaleUpperCase();
  }
  return '';
}
