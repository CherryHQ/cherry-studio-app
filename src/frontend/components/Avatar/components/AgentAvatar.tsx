import type { AvatarFrameStyle } from '@cherrystudio/avatar-motion/schema';
import {
  type CherryIpColorId,
  type CherryIpOutfitId,
  type CherryIpState,
  parseCherryIpAvatarSpec,
} from '@cherrystudio/cherry-avatar';
import {
  AvatarMirror,
  type AvatarMirrorProps,
  CherryIpAvatar,
  IdentityAvatar,
  MotionAvatar,
  Profile,
} from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { useTransientValue } from '@cherrystudio/ui/utils';
import { memo, type ReactNode, useCallback, useMemo, useState } from 'react';

import { AgentEmojiAvatarSchema, DEEPSEEK_AGENT_AVATAR } from '@/shared/data/types/agent';

const DEEPSEEK_AVATAR_IMAGE = require('@/assets/avatars/deepseek.webp');
const AGENT_AVATAR_SIZE = 40;
const MIRROR_VECTOR_SCALE = 1.12;
const DEFAULT_EMPTY_AVATAR_OUTFIT: CherryIpOutfitId = 'mochi';
const DEFAULT_EMPTY_AVATAR_COLOR: CherryIpColorId = 'cherry';
const PLAYFUL_TAP_STATES: readonly CherryIpState[] = [
  'success',
  'thinking',
  'searching',
  'running',
];
const TAP_REACTION_HOLD_MS = 1400;

export type AgentAvatarVariant = 'list' | 'detail' | 'mirror';

type AgentAvatarProps = {
  /** Defaults to `name`; pass one explicitly when the name may be blank. */
  accessibilityLabel?: string;
  /** Play expressive Cherry IP animation (defaults to `false` for `list`, `true` for `detail`/`mirror`). */
  animated?: boolean;
  /** Stored avatar value; emoji, Cherry IP presets, and bundled avatars render without a managed image URI. */
  avatar?: null | string;
  /** Optional corner badge (used by the `mirror` variant, e.g. CloudMark). */
  badge?: ReactNode;
  /** Semantic Cherry IP expression state for preset avatars and mirror framing. */
  cherryState?: CherryIpState;
  /** Desktop text/emoji avatar, distinct from a local managed file reference. */
  emoji?: string;
  name: string;
  onPress?: () => void;
  size?: number;
  testID?: string;
  /** Resolved image URI — an Agent's `avatarUri`, or a draft the user just picked. */
  uri?: null | string;
  /** Resolved `.cavatar` archive URI for live Skia/Reanimated playback in `mirror` and `detail`. */
  motionUri?: null | string;
  /** Stored frame mode from the `.cavatar` manifest (`bare` sits flush on AvatarNamePill). */
  motionFrame?: AvatarFrameStyle | null;
  variant?: AgentAvatarVariant;
};

type ResolvedAgentArtwork = {
  avatarEmoji: string | undefined;
  cachePolicy: 'memory' | 'memory-disk';
  cherrySpec: { color: CherryIpColorId; outfit: CherryIpOutfitId } | undefined;
  motionFrameStyle: AvatarFrameStyle;
  motionUri: string | undefined;
  posterUri: string | undefined;
  recyclingKey: string | null | undefined;
  source: AvatarMirrorProps['source'];
};

function pickPlayfulState(current: CherryIpState | undefined): CherryIpState {
  const candidates = current
    ? PLAYFUL_TAP_STATES.filter((candidate) => candidate !== current)
    : PLAYFUL_TAP_STATES;
  return candidates[Math.floor(Math.random() * candidates.length)] ?? 'success';
}

function AgentMirrorAvatar({
  animated,
  artwork,
  badge,
  cherryState,
  label,
  onPress,
  testID,
}: {
  animated: boolean;
  artwork: ResolvedAgentArtwork;
  badge?: ReactNode;
  cherryState: CherryIpState;
  label: string;
  onPress?: () => void;
  testID?: string;
}) {
  const { show: showTapState, value: tapState } =
    useTransientValue<CherryIpState>(TAP_REACTION_HOLD_MS);
  const [reactionTrigger, setReactionTrigger] = useState(0);

  const handleMirrorPress = useCallback(() => {
    setReactionTrigger((count) => count + 1);
    if ((artwork.cherrySpec || artwork.motionUri) && cherryState === 'idle') {
      showTapState(pickPlayfulState(tapState));
    }
    onPress?.();
  }, [artwork.cherrySpec, artwork.motionUri, cherryState, onPress, showTapState, tapState]);

  const effectiveCherryState = cherryState !== 'idle' ? cherryState : (tapState ?? 'idle');
  const isMirrorActive =
    animated &&
    (effectiveCherryState === 'thinking' ||
      effectiveCherryState === 'searching' ||
      effectiveCherryState === 'running');
  const mirrorUnit = Math.min(avatarMetrics.mirror.width, avatarMetrics.mirror.height);
  const motionMirrorSize =
    artwork.motionFrameStyle === 'bare' ? Math.round(mirrorUnit * MIRROR_VECTOR_SCALE) : mirrorUnit;

  return (
    <AvatarMirror
      accessibilityLabel={label}
      active={isMirrorActive}
      badge={badge}
      cachePolicy={artwork.cachePolicy}
      contentKind={
        artwork.motionUri ? (artwork.motionFrameStyle === 'circle' ? 'image' : 'vector') : undefined
      }
      emoji={
        artwork.source || artwork.cherrySpec || artwork.motionUri
          ? undefined
          : (artwork.avatarEmoji ?? '')
      }
      height={avatarMetrics.mirror.height}
      onPress={handleMirrorPress}
      recyclingKey={artwork.recyclingKey}
      source={artwork.motionUri ? undefined : artwork.source}
      testID={testID}
      width={avatarMetrics.mirror.width}
    >
      {artwork.motionUri ? (
        <MotionAvatar
          animated={animated}
          posterUri={artwork.posterUri}
          reactionTrigger={reactionTrigger}
          size={motionMirrorSize}
          state={effectiveCherryState}
          uri={artwork.motionUri}
        />
      ) : !artwork.source && artwork.cherrySpec ? (
        <CherryIpAvatar
          animated={animated}
          color={artwork.cherrySpec.color}
          outfit={artwork.cherrySpec.outfit}
          reactionTrigger={reactionTrigger}
          size={Math.round(mirrorUnit * MIRROR_VECTOR_SCALE)}
          state={effectiveCherryState}
        />
      ) : null}
    </AvatarMirror>
  );
}

/**
 * Unified Agent avatar supporting three placements (`list`, `detail`, `mirror`):
 * resolved image, bundled image, Cherry IP preset, configured emoji, or the
 * empty-avatar fallback (red mochi). Rendered without neutral background fills.
 */
export const AgentAvatar = memo(function AgentAvatar({
  accessibilityLabel,
  animated,
  avatar,
  badge,
  cherryState = 'idle',
  emoji,
  name,
  onPress,
  size,
  testID,
  uri,
  motionUri,
  motionFrame,
  variant = 'list',
}: AgentAvatarProps) {
  const resolvedSize = size ?? (variant === 'detail' ? Profile.avatarSize : AGENT_AVATAR_SIZE);
  const resolvedAnimated = animated ?? variant !== 'list';
  const cachePolicy = uri?.startsWith('data:') ? 'memory' : 'memory-disk';
  const label = accessibilityLabel ?? name;
  const resolvedMotionUri = variant !== 'list' && motionUri ? motionUri : undefined;
  const resolvedMotionFrameStyle: AvatarFrameStyle = motionFrame ?? 'bare';

  const builtInImage = avatar === DEEPSEEK_AGENT_AVATAR ? DEEPSEEK_AVATAR_IMAGE : undefined;
  const source = useMemo(() => (uri ? { uri } : builtInImage), [builtInImage, uri]);
  const explicitCherrySpec =
    source || resolvedMotionUri
      ? undefined
      : (parseCherryIpAvatarSpec(emoji?.trim()) ?? parseCherryIpAvatarSpec(avatar ?? undefined));
  const avatarEmoji =
    source || explicitCherrySpec || resolvedMotionUri
      ? undefined
      : emoji?.trim() ||
        (avatar && AgentEmojiAvatarSchema.safeParse(avatar).success ? avatar : undefined);
  const cherrySpec =
    explicitCherrySpec ??
    (!source && !avatarEmoji && !resolvedMotionUri
      ? { color: DEFAULT_EMPTY_AVATAR_COLOR, outfit: DEFAULT_EMPTY_AVATAR_OUTFIT }
      : undefined);

  if (variant === 'mirror') {
    return (
      <AgentMirrorAvatar
        animated={resolvedAnimated}
        artwork={{
          avatarEmoji,
          cachePolicy,
          cherrySpec,
          motionFrameStyle: resolvedMotionFrameStyle,
          motionUri: resolvedMotionUri,
          posterUri: uri ?? undefined,
          recyclingKey: uri || avatar,
          source,
        }}
        badge={badge}
        cherryState={cherryState}
        label={label}
        onPress={onPress}
        testID={testID}
      />
    );
  }

  return (
    <IdentityAvatar
      accessibilityLabel={label}
      bare
      cachePolicy={cachePolicy}
      emoji={avatarEmoji}
      fallbackContent={
        resolvedMotionUri ? (
          <MotionAvatar
            animated={resolvedAnimated}
            posterUri={uri}
            size={resolvedSize}
            state={cherryState}
            uri={resolvedMotionUri}
          />
        ) : cherrySpec ? (
          <CherryIpAvatar
            animated={resolvedAnimated}
            color={cherrySpec.color}
            outfit={cherrySpec.outfit}
            size={resolvedSize}
            state={cherryState}
          />
        ) : undefined
      }
      recyclingKey={uri || avatar}
      size={resolvedSize}
      source={resolvedMotionUri ? undefined : source}
      testID={testID}
    />
  );
});
