import type { AvatarMotionState } from '@cherrystudio/avatar-motion/schema';
import { Button, Chip, MotionAvatar, TactilePressable } from '@cherrystudio/ui/components';
import { avatarMetrics, CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';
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
  | 'avatarStudio.state.idle'
  | 'avatarStudio.state.thinking'
  | 'avatarStudio.state.running'
  | 'avatarStudio.state.success'
> = {
  idle: 'avatarStudio.state.idle',
  thinking: 'avatarStudio.state.thinking',
  running: 'avatarStudio.state.running',
  success: 'avatarStudio.state.success',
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

  const handleApply = async () => {
    if (!onApply || applyStatus === 'applying') return;
    setApplyStatus('applying');
    try {
      await onApply(uri);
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
                  ? 'avatarStudio.actions.applied'
                  : 'avatarStudio.actions.apply',
              )}
            </Button.Label>
          </Button>
        ) : null}
      </ContentStack>
    </CardContainer>
  );
}
