import {
  Swarm,
  type SwarmAvatarStackItem,
  type SwarmVisualStatus,
} from '@cherrystudio/ui/components';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { selectSwarmCapsule } from '@/shared/swarm';

import { resolveSwarmAvatarConfig, resolveSwarmAvatarRenderMode } from './swarmAvatarPreset';
import { useSwarm } from './SwarmContext';
import { getSwarmStatusLabel } from './swarmLabels';

export type SwarmCapsuleCardProps = {
  readonly variant?: 'floating' | 'inline';
  readonly testID?: string;
};

/**
 * Compact progress capsule rendered either above the chat composer (`floating`)
 * or inline inside a Swarm-producing assistant message (`inline`).
 */
export const SwarmCapsuleCard = memo(function SwarmCapsuleCard({
  testID = 'chat-swarm-capsule',
  variant = 'floating',
}: SwarmCapsuleCardProps) {
  const { t } = useTranslation();
  const { coordinator, openWorkbench, primarySwarm } = useSwarm();

  const capsule = useMemo(
    () => (primarySwarm ? selectSwarmCapsule(primarySwarm) : undefined),
    [primarySwarm],
  );

  const avatars = useMemo<readonly SwarmAvatarStackItem[]>(() => {
    if (!primarySwarm) return [];
    return primarySwarm.members.map((member) => {
      const avatarConfig = resolveSwarmAvatarConfig(member.name, coordinator, member.status);
      const renderMode = resolveSwarmAvatarRenderMode({
        placement: 'capsule',
        status: member.status,
      });
      return {
        key: member.name,
        render: (size) => (
          <AgentAvatar
            animated={renderMode.animated}
            avatar={avatarConfig.avatar}
            cherryState={renderMode.cherryState}
            name={avatarConfig.name}
            size={size}
            uri={avatarConfig.uri}
          />
        ),
      };
    });
  }, [coordinator, primarySwarm]);

  if (!primarySwarm || !capsule) return null;

  const visualStatus: SwarmVisualStatus =
    capsule.status === 'active' && capsule.pendingDecisionCount > 0 ? 'blocked' : capsule.status;
  const statusLabel = getSwarmStatusLabel(visualStatus, t);
  const summaryText =
    capsule.totalWorkers === 0
      ? t('chat.swarm.capsule.preparing')
      : capsule.status === 'completed'
        ? t('chat.swarm.capsule.completedSummary', {
            done: capsule.doneCount,
            total: capsule.totalWorkers,
          })
        : t('chat.swarm.capsule.progressSummary', {
            working: capsule.workingCount,
            done: capsule.doneCount,
            total: capsule.totalWorkers,
          });

  const attentionText = capsule.leadingDecision
    ? capsule.pendingDecisionCount > 1
      ? t('chat.swarm.capsule.waitingMultiple', {
          member: capsule.leadingDecision.memberName,
          count: capsule.pendingDecisionCount,
        })
      : t('chat.swarm.capsule.waitingSingle', {
          member: capsule.leadingDecision.memberName,
        })
    : undefined;

  const countText =
    capsule.totalWorkers > 0 ? `${capsule.doneCount}/${capsule.totalWorkers}` : undefined;

  const accessibilityLabel = `${t('chat.swarm.capsule.accessibilityLabel', {
    title: capsule.title,
    status: statusLabel,
  })}, ${summaryText}`;

  return (
    <Swarm.Capsule
      accessibilityLabel={accessibilityLabel}
      attentionText={attentionText}
      avatars={avatars}
      countText={countText}
      onPress={() => openWorkbench({ swarmId: capsule.swarmId, tab: 'stage' })}
      progressRatio={capsule.progressRatio}
      status={visualStatus}
      testID={testID}
      title={capsule.title}
      variant={variant}
    />
  );
});
