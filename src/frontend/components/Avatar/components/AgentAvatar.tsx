import { IdentityAvatar } from '@cherrystudio/ui/components';

import { AgentEmojiAvatarSchema, DEEPSEEK_AGENT_AVATAR } from '@/shared/data/types/agent';

const DEEPSEEK_AVATAR_IMAGE = require('@/assets/avatars/deepseek.webp');
type AgentAvatarProps = {
  /** Defaults to `name`; pass one explicitly when the name may be blank. */
  accessibilityLabel?: string;
  /** Stored avatar value; emoji and bundled avatars render without a managed image URI. */
  avatar?: null | string;
  /** Desktop text/emoji avatar, distinct from a local managed file reference. */
  emoji?: string;
  name: string;
  size?: number;
  testID?: string;
  /** Resolved image URI — an Agent's `avatarUri`, or a draft the user just picked. */
  uri?: null | string;
};

/**
 * Round Agent avatar: resolved image, bundled image, configured emoji, then the
 * name's initial on the neutral fallback fill. A blank name leaves the fill empty.
 */
export function AgentAvatar({
  accessibilityLabel,
  avatar,
  emoji,
  name,
  size,
  testID,
  uri,
}: AgentAvatarProps) {
  const builtInImage = avatar === DEEPSEEK_AGENT_AVATAR ? DEEPSEEK_AVATAR_IMAGE : undefined;
  const source = uri ? { uri } : builtInImage;
  const avatarEmoji = source
    ? undefined
    : emoji?.trim() ||
      (avatar && AgentEmojiAvatarSchema.safeParse(avatar).success ? avatar : undefined);

  return (
    <IdentityAvatar
      accessibilityLabel={accessibilityLabel ?? name}
      size={size}
      testID={testID}
      source={source}
      emoji={avatarEmoji}
      initial={getInitial(name)}
      recyclingKey={uri || avatar}
      cachePolicy={uri?.startsWith('data:') ? 'memory' : 'memory-disk'}
    />
  );
}
/** First code point of the name, uppercased where the script has case. */
function getInitial(name: string) {
  for (const character of name.trim()) {
    return character.toLocaleUpperCase();
  }
  return '';
}
