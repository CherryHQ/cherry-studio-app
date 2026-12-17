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
  Profile,
} from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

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
  mirrorHeight?: number;
  mirrorWidth?: number;
  name: string;
  onPress?: () => void;
  size?: number;
  testID?: string;
  /** Resolved image URI — an Agent's `avatarUri`, or a draft the user just picked. */
  uri?: null | string;
  variant?: AgentAvatarVariant;
};

type ResolvedAgentArtwork = {
  avatarEmoji: string | undefined;
  cachePolicy: 'memory' | 'memory-disk';
  cherrySpec: { color: CherryIpColorId; outfit: CherryIpOutfitId } | undefined;
  recyclingKey: string | null | undefined;
  source: AvatarMirrorProps['source'];
};

function pickPlayfulState(current: CherryIpState | null): CherryIpState {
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
  mirrorHeight,
  mirrorWidth,
  onPress,
  testID,
}: {
  animated: boolean;
  artwork: ResolvedAgentArtwork;
  badge?: ReactNode;
  cherryState: CherryIpState;
  label: string;
  mirrorHeight: number;
  mirrorWidth: number;
  onPress?: () => void;
  testID?: string;
}) {
  const [tapState, setTapState] = useState<CherryIpState | null>(null);
  const [reactionTrigger, setReactionTrigger] = useState(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current);
      }
    },
    [],
  );

  const handleMirrorPress = useCallback(() => {
    setReactionTrigger((count) => count + 1);
    if (artwork.cherrySpec && cherryState === 'idle') {
      setTapState((current) => pickPlayfulState(current));
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current);
      }
      tapTimerRef.current = setTimeout(() => {
        tapTimerRef.current = null;
        setTapState(null);
      }, TAP_REACTION_HOLD_MS);
    }
    onPress?.();
  }, [artwork.cherrySpec, cherryState, onPress]);

  const effectiveCherryState = cherryState !== 'idle' ? cherryState : (tapState ?? 'idle');
  const isMirrorActive =
    effectiveCherryState === 'thinking' ||
    effectiveCherryState === 'searching' ||
    effectiveCherryState === 'running';
  const mirrorUnit = Math.min(mirrorWidth, mirrorHeight);

  return (
    <AvatarMirror
      accessibilityLabel={label}
      active={isMirrorActive}
      badge={badge}
      cachePolicy={artwork.cachePolicy}
      emoji={artwork.source || artwork.cherrySpec ? undefined : (artwork.avatarEmoji ?? '')}
      height={mirrorHeight}
      onPress={handleMirrorPress}
      recyclingKey={artwork.recyclingKey}
      source={artwork.source}
      testID={testID}
      width={mirrorWidth}
    >
      {!artwork.source && artwork.cherrySpec ? (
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
export function AgentAvatar({
  accessibilityLabel,
  animated,
  avatar,
  badge,
  cherryState = 'idle',
  emoji,
  mirrorHeight = avatarMetrics.mirror.height,
  mirrorWidth = avatarMetrics.mirror.width,
  name,
  onPress,
  size,
  testID,
  uri,
  variant = 'list',
}: AgentAvatarProps) {
  const resolvedSize = size ?? (variant === 'detail' ? Profile.avatarSize : AGENT_AVATAR_SIZE);
  const resolvedAnimated = animated ?? variant !== 'list';
  const cachePolicy = uri?.startsWith('data:') ? 'memory' : 'memory-disk';
  const label = accessibilityLabel ?? name;

  const builtInImage = avatar === DEEPSEEK_AGENT_AVATAR ? DEEPSEEK_AVATAR_IMAGE : undefined;
  const source = uri ? { uri } : builtInImage;
  const explicitCherrySpec = source
    ? undefined
    : (parseCherryIpAvatarSpec(emoji?.trim()) ?? parseCherryIpAvatarSpec(avatar ?? undefined));
  const avatarEmoji =
    source || explicitCherrySpec
      ? undefined
      : emoji?.trim() ||
        (avatar && AgentEmojiAvatarSchema.safeParse(avatar).success ? avatar : undefined);
  const cherrySpec =
    explicitCherrySpec ??
    (!source && !avatarEmoji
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
          recyclingKey: uri || avatar,
          source,
        }}
        badge={badge}
        cherryState={cherryState}
        label={label}
        mirrorHeight={mirrorHeight}
        mirrorWidth={mirrorWidth}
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
        cherrySpec ? (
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
      source={source}
      testID={testID}
    />
  );
}
