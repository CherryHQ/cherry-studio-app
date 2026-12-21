import { extractAvatarAssets, repackAvatarArchiveOptions } from '@cherrystudio/avatar-motion/cache';
import type {
  AvatarFrameStyle,
  AvatarMotionManifest,
  AvatarMotionPreset,
  AvatarMotionState,
} from '@cherrystudio/avatar-motion/schema';
import { Button, Chip, MotionAvatar, TactilePressable } from '@cherrystudio/ui/components';
import { avatarMetrics, CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMotionAvatarApply } from './MotionAvatarActionContext';

const PREVIEW_STATES = [
  'idle',
  'thinking',
  'running',
  'success',
] as const satisfies readonly AvatarMotionState[];

const STATE_LABEL_KEYS: Record<
  (typeof PREVIEW_STATES)[number],
  | 'avatarMotion.state.idle'
  | 'avatarMotion.state.thinking'
  | 'avatarMotion.state.running'
  | 'avatarMotion.state.success'
> = {
  idle: 'avatarMotion.state.idle',
  thinking: 'avatarMotion.state.thinking',
  running: 'avatarMotion.state.running',
  success: 'avatarMotion.state.success',
};

const PRESET_OPTIONS = [
  'calm',
  'lively',
  'bouncy',
] as const satisfies readonly AvatarMotionPreset[];

const PRESET_LABEL_KEYS: Record<
  AvatarMotionPreset,
  'avatarMotion.preset.calm' | 'avatarMotion.preset.lively' | 'avatarMotion.preset.bouncy'
> = {
  calm: 'avatarMotion.preset.calm',
  lively: 'avatarMotion.preset.lively',
  bouncy: 'avatarMotion.preset.bouncy',
};

const FRAME_OPTIONS = ['bare', 'circle'] as const satisfies readonly AvatarFrameStyle[];

const FRAME_LABEL_KEYS: Record<
  AvatarFrameStyle,
  'avatarMotion.frame.bare' | 'avatarMotion.frame.circle'
> = {
  bare: 'avatarMotion.frame.bare',
  circle: 'avatarMotion.frame.circle',
};

/**
 * Interactive inline preview card rendered in chat transcripts for `.cavatar`
 * artifacts produced by `avatar_pack`.
 */
export function MotionAvatarArtifactCard({ name, uri }: { name: string; uri: string }) {
  const { t } = useTranslation();
  const onApply = useMotionAvatarApply();
  const [activeState, setActiveState] = useState<AvatarMotionState>('idle');
  const [reactionTrigger, setReactionTrigger] = useState(0);
  const [applyStatus, setApplyStatus] = useState<'idle' | 'applying' | 'applied'>('idle');
  const [loadedAsset, setLoadedAsset] = useState<{
    uri: string;
    manifest: AvatarMotionManifest;
  } | null>(null);
  const [preset, setPreset] = useState<AvatarMotionPreset>('lively');
  const [frameStyle, setFrameStyle] = useState<AvatarFrameStyle>('bare');
  const [syncedUri, setSyncedUri] = useState(uri);

  if (uri !== syncedUri) {
    setSyncedUri(uri);
    setApplyStatus('idle');
    setPreset('lively');
    setFrameStyle('bare');
  }

  useEffect(() => {
    let active = true;
    void extractAvatarAssets(uri)
      .then((extracted) => {
        if (!active) return;
        setLoadedAsset({ uri, manifest: extracted.manifest });
        setPreset(extracted.manifest.motionPreset);
        setFrameStyle(extracted.manifest.frameStyle);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [uri]);

  const baseManifest = loadedAsset?.uri === uri ? loadedAsset.manifest : null;

  const canToggleFrame = baseManifest?.hasTransparency ?? false;

  const handleSelectPreset = (nextPreset: AvatarMotionPreset) => {
    setPreset(nextPreset);
    setApplyStatus('idle');
  };

  const handleSelectFrame = (nextFrame: AvatarFrameStyle) => {
    if (!canToggleFrame) return;
    setFrameStyle(nextFrame);
    setApplyStatus('idle');
  };

  const handleApply = async () => {
    if (!onApply || applyStatus === 'applying') return;
    setApplyStatus('applying');
    try {
      const effectiveFrame = canToggleFrame ? frameStyle : 'circle';
      const needsRepack =
        baseManifest !== null &&
        (preset !== baseManifest.motionPreset || effectiveFrame !== baseManifest.frameStyle);
      const targetUri = needsRepack
        ? await repackAvatarArchiveOptions(uri, {
            motionPreset: preset,
            frameStyle: effectiveFrame,
          })
        : uri;
      await onApply(targetUri);
      setApplyStatus('applied');
    } catch {
      setApplyStatus('idle');
    }
  };

  return (
    <CardContainer bordered>
      <ContentStack align="center" gap="item">
        <TactilePressable
          accessibilityLabel={name}
          accessibilityRole="button"
          onPress={() => setReactionTrigger((count) => count + 1)}
          testID="motion-avatar-artifact-stage"
        >
          <MotionAvatar
            animated
            frameStyleOverride={canToggleFrame ? frameStyle : undefined}
            motionPresetOverride={preset}
            reactionTrigger={reactionTrigger}
            size={avatarMetrics.preview}
            state={activeState}
            uri={uri}
          />
        </TactilePressable>
        <Inline gap="compact" justify="center" wrap>
          {PREVIEW_STATES.map((state) => (
            <Chip.Selectable
              key={state}
              onSelectedChange={() => setActiveState(state)}
              selected={activeState === state}
            >
              {t(STATE_LABEL_KEYS[state])}
            </Chip.Selectable>
          ))}
        </Inline>
        <Inline gap="compact" justify="center" wrap>
          {PRESET_OPTIONS.map((option) => (
            <Chip.Selectable
              key={option}
              onSelectedChange={() => handleSelectPreset(option)}
              selected={preset === option}
              testID={`motion-avatar-preset-${option}`}
            >
              {t(PRESET_LABEL_KEYS[option])}
            </Chip.Selectable>
          ))}
          {canToggleFrame
            ? FRAME_OPTIONS.map((option) => (
                <Chip.Selectable
                  key={option}
                  onSelectedChange={() => handleSelectFrame(option)}
                  selected={frameStyle === option}
                  testID={`motion-avatar-frame-${option}`}
                >
                  {t(FRAME_LABEL_KEYS[option])}
                </Chip.Selectable>
              ))
            : null}
        </Inline>
        {onApply ? (
          <Button
            disabled={applyStatus === 'applying'}
            onPress={() => void handleApply()}
            size="sm"
            testID="motion-avatar-artifact-apply"
            variant={applyStatus === 'applied' ? 'secondary' : 'default'}
          >
            <Button.Label>
              {t(
                applyStatus === 'applied'
                  ? 'avatarMotion.actions.applied'
                  : 'avatarMotion.actions.apply',
              )}
            </Button.Label>
          </Button>
        ) : null}
      </ContentStack>
    </CardContainer>
  );
}
