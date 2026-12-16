import { type CherryIpState, parseCherryIpAvatarSpec } from '@cherrystudio/cherry-avatar';
import { CherryIpAvatar, IdentityAvatar } from '@cherrystudio/ui/components';

import { AgentEmojiAvatarSchema, DEEPSEEK_AGENT_AVATAR } from '@/shared/data/types/agent';

const DEEPSEEK_AVATAR_IMAGE = require('@/assets/avatars/deepseek.webp');
const AGENT_AVATAR_SIZE = 40;
const CHERRY_IP_SCALE = 0.84;

type AgentAvatarProps = {
  /** Defaults to `name`; pass one explicitly when the name may be blank. */
  accessibilityLabel?: string;
  /** Play expressive Cherry IP animation (explicit opt-in only; defaults to static). */
  animated?: boolean;
  /** Stored avatar value; emoji, Cherry IP presets, and bundled avatars render without a managed image URI. */
  avatar?: null | string;
  /** Semantic Cherry IP expression state for preset avatars. */
  cherryState?: CherryIpState;
  /** Desktop text/emoji avatar, distinct from a local managed file reference. */
  emoji?: string;
  name: string;
  size?: number;
  testID?: string;
  /** Resolved image URI — an Agent's `avatarUri`, or a draft the user just picked. */
  uri?: null | string;
};

/**
 * Round Agent avatar: resolved image, bundled image, Cherry IP animated preset,
 * configured emoji, then the name's initial on the neutral fallback fill.
 */
export function AgentAvatar({
  accessibilityLabel,
  animated = false,
  avatar,
  cherryState = 'idle',
  emoji,
  name,
  size = AGENT_AVATAR_SIZE,
  testID,
  uri,
}: AgentAvatarProps) {
  const builtInImage = avatar === DEEPSEEK_AGENT_AVATAR ? DEEPSEEK_AVATAR_IMAGE : undefined;
  const source = uri ? { uri } : builtInImage;
  const cherrySpec = source
    ? undefined
    : (parseCherryIpAvatarSpec(emoji?.trim()) ?? parseCherryIpAvatarSpec(avatar ?? undefined));
  const avatarEmoji =
    source || cherrySpec
      ? undefined
      : emoji?.trim() ||
        (avatar && AgentEmojiAvatarSchema.safeParse(avatar).success ? avatar : undefined);

  return (
    <IdentityAvatar
      accessibilityLabel={accessibilityLabel ?? name}
      cachePolicy={uri?.startsWith('data:') ? 'memory' : 'memory-disk'}
      emoji={avatarEmoji}
      fallbackContent={
        cherrySpec ? (
          <CherryIpAvatar
            animated={animated}
            color={cherrySpec.color}
            outfit={cherrySpec.outfit}
            size={Math.round(size * CHERRY_IP_SCALE)}
            state={cherryState}
          />
        ) : undefined
      }
      initial={getInitial(name)}
      recyclingKey={uri || avatar}
      size={size}
      source={source}
      testID={testID}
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
